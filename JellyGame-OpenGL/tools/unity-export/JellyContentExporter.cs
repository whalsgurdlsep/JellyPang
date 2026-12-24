using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Unity.AI.Navigation;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.AI;
using UnityEngine.LowLevel;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private readonly string output;
    private readonly Dictionary<string, AssetRecord> assets = new Dictionary<string, AssetRecord>();
    private readonly Dictionary<string, string> hashes = new Dictionary<string, string>();
    private readonly Dictionary<Mesh, string> generatedMeshes = new Dictionary<Mesh, string>();
    private readonly HashSet<string> prefabInstanceIds = new HashSet<string>();
    private readonly HashSet<string> sourceCopies = new HashSet<string>();
    private readonly List<string> unresolved = new List<string>();

    private StageOneExporter(string output)
    {
        this.output = Path.GetFullPath(output);
    }

    [MenuItem("Tools/JellyGame/Export Stage One")]
    public static void ExportFromMenu()
    {
        string output = EditorUtility.OpenFolderPanel("Select the stage-one export directory", "", "");
        if (!string.IsNullOrEmpty(output))
        {
            new StageOneExporter(output).Export();
        }
    }

    public static void ExportBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-jelly-stage1-root");
        if (index < 0 || index + 1 == args.Length || string.IsNullOrWhiteSpace(args[index + 1]))
        {
            throw new ArgumentException("Specify -jelly-stage1-root followed by an output directory.");
        }
        new StageOneExporter(args[index + 1]).Export();
    }

    private void Export()
    {
        foreach (string name in new[] { "Main", "Game" })
        {
            CaptureScene(name);
        }

        // Resources.Load and AudioMixer snapshots also reference assets outside scene fields.
        foreach (string path in AssetDatabase.GetAllAssetPaths().Where(p => p.StartsWith("Assets/Resources/", StringComparison.Ordinal)
                     && !AssetDatabase.IsValidFolder(p)).OrderBy(p => p, StringComparer.Ordinal))
        {
            foreach (Object asset in AssetDatabase.LoadAllAssetsAtPath(path))
            {
                if (asset != null)
                {
                    Reference(asset);
                }
            }
        }

        foreach (string filename in new[] { "DynamicsManager.asset", "TimeManager.asset", "NavMeshAreas.asset", "TagManager.asset", "MonoManager.asset" })
        {
            string path = "ProjectSettings/" + filename;
            if (File.Exists(path))
            {
                Copy(path, path);
            }
        }

        WriteJson("engine.json", new EngineRecord
        {
            unityVersion = Application.unityVersion,
            fixedSeconds = Time.fixedDeltaTime,
            maximumDeltaSeconds = Time.maximumDeltaTime,
            gravity = Physics.gravity,
            playerLoop = DescribeLoop(PlayerLoop.GetDefaultPlayerLoop()).ToArray(),
        });
        WriteJson("assets.json", new Catalog
        {
            assets = assets.Values.OrderBy(asset => asset.id, StringComparer.Ordinal).ToArray(),
            unresolved = unresolved.OrderBy(value => value, StringComparer.Ordinal).ToArray(),
        });
        Debug.Log($"Stage 1: {assets.Count} asset IDs, {unresolved.Count} unresolved scene reference fields. Output: {output}");
    }

    private void CaptureScene(string name)
    {
        string path = $"Assets/Scenes/{name}.unity";
        Scene previous = SceneManager.GetActiveScene();
        Scene scene = SceneManager.GetSceneByPath(path);
        bool openedHere = !scene.isLoaded;
        if (openedHere)
        {
            scene = EditorSceneManager.OpenScene(path, OpenSceneMode.Additive);
        }

        try
        {
            if (scene.isDirty)
            {
                throw new InvalidOperationException($"Save {path} before exporting.");
            }
            SceneManager.SetActiveScene(scene);
            prefabInstanceIds.Clear();
            GameObject[] roots = scene.GetRootGameObjects();
            Transform[] transforms = roots.SelectMany(root => root.GetComponentsInChildren<Transform>(true)).ToArray();
            var nodes = transforms.Select(CaptureNode).ToArray();
            var dependencies = AssetDatabase.GetDependencies(path, true)
                .Where(dependency => dependency != path)
                .OrderBy(dependency => dependency, StringComparer.Ordinal).ToArray();
            foreach (string dependency in dependencies)
            {
                // Load subassets so FBX meshes/clips, atlas siblings, and mixer groups have individual IDs.
                foreach (Object asset in AssetDatabase.LoadAllAssetsAtPath(dependency))
                {
                    if (asset != null && !(asset is DefaultAsset))
                    {
                        Reference(asset);
                    }
                }
            }

            WriteJson(name + ".scene.json", new SceneRecord
            {
                path = path,
                guid = AssetDatabase.AssetPathToGUID(path),
                dependencies = dependencies,
                nodes = nodes,
                prefabInstanceIds = prefabInstanceIds.OrderBy(id => id, StringComparer.Ordinal).ToArray(),
                navigation = CaptureNavigation(scene, transforms),
            });
            if (name == "Game")
            {
                CaptureSample(roots);
            }
            Debug.Log($"Stage 1 {name}: {nodes.Length} nodes, {nodes.Sum(node => node.components.Length)} components.");
        }
        finally
        {
            if (previous.isLoaded && previous != scene)
            {
                SceneManager.SetActiveScene(previous);
            }
            if (openedHere)
            {
                EditorSceneManager.CloseScene(scene, true);
            }
        }
    }

    private NodeRecord CaptureNode(Transform transform)
    {
        GameObject node = transform.gameObject;
        string id = SceneId(node);
        Component[] components = node.GetComponents<Component>();
        foreach (Component component in components)
        {
            if (component == null)
            {
                unresolved.Add($"{node.scene.path} {id} {node.name}: missing component script");
            }
        }
        GameObject prefabRoot = PrefabUtility.GetNearestPrefabInstanceRoot(node);
        PropertyModification[] overrides = prefabRoot == node
            ? PrefabUtility.GetPropertyModifications(node) ?? Array.Empty<PropertyModification>()
            : Array.Empty<PropertyModification>();
        return new NodeRecord
        {
            id = id,
            name = node.name,
            parentId = transform.parent == null ? "" : SceneId(transform.parent.gameObject),
            sibling = transform.GetSiblingIndex(),
            activeSelf = node.activeSelf,
            activeInHierarchy = node.activeInHierarchy,
            layer = node.layer,
            tag = node.tag,
            localPosition = transform.localPosition,
            localRotation = transform.localRotation,
            localScale = transform.localScale,
            prefabSources = PrefabSources(node),
            prefabRootId = prefabRoot == null ? "" : SceneId(prefabRoot),
            overrides = overrides.Select(item => new PropertyRecord
            {
                path = item.propertyPath,
                value = item.value ?? "",
                targetId = Reference(item.target),
                referenceId = Reference(item.objectReference),
                type = "PrefabOverride",
            }).OrderBy(item => item.targetId, StringComparer.Ordinal)
                .ThenBy(item => item.path, StringComparer.Ordinal).ToArray(),
            components = components.Where(item => item != null).Select(CaptureComponent).ToArray(),
        };
    }

    private ComponentRecord CaptureComponent(Component component)
    {
        string id = SceneId(component);
        string type = component.GetType().FullName;
        return new ComponentRecord
        {
            id = id,
            type = type,
            prefabSources = PrefabSources(component),
            executionOrder = component is MonoBehaviour script && MonoScript.FromMonoBehaviour(script) is MonoScript source
                ? MonoImporter.GetExecutionOrder(source) : 0,
            properties = CaptureProperties(component,
                $"{component.gameObject.scene.path} {id} {component.name} {type}"),
        };
    }

    private PropertyRecord[] CaptureProperties(Object target, string context)
    {
        var result = new List<PropertyRecord>();
        using (var serialized = new SerializedObject(target))
        using (SerializedProperty property = serialized.GetIterator())
        {
            bool children = true;
            while (property.Next(children))
            {
                children = property.propertyType == SerializedPropertyType.Generic ||
                    property.propertyType == SerializedPropertyType.ManagedReference;
                if (children)
                {
                    continue;
                }
                var record = new PropertyRecord
                {
                    path = property.propertyPath,
                    type = property.propertyType.ToString(),
                    value = "",
                    referenceId = "",
                };
                switch (property.propertyType)
                {
                    case SerializedPropertyType.ObjectReference:
                        Object reference = property.objectReferenceValue;
                        if (reference is Mesh generated && !EditorUtility.IsPersistent(generated))
                        {
                            record.referenceId = CaptureGeneratedMesh(generated, SceneId(target), property.propertyPath);
                        }
                        else
                        {
                            record.referenceId = Reference(reference);
                        }
                        if (property.propertyPath == "m_PrefabInstance" && !string.IsNullOrEmpty(record.referenceId))
                        {
                            prefabInstanceIds.Add(record.referenceId);
                        }
                        if (string.IsNullOrEmpty(record.referenceId) && property.objectReferenceInstanceIDValue != 0)
                        {
                            unresolved.Add($"{context} {property.propertyPath}: missing serialized target");
                        }
                        break;
                    case SerializedPropertyType.AnimationCurve:
                        record.value = JsonUtility.ToJson(new CurveRecord { curve = property.animationCurveValue });
                        break;
                    case SerializedPropertyType.Gradient:
                        record.value = JsonUtility.ToJson(new GradientRecord { gradient = property.gradientValue });
                        break;
                    case SerializedPropertyType.Enum:
                        record.value = property.intValue.ToString(CultureInfo.InvariantCulture);
                        break;
                    case SerializedPropertyType.LayerMask:
                    case SerializedPropertyType.ArraySize:
                    case SerializedPropertyType.Character:
                        record.value = property.intValue.ToString(CultureInfo.InvariantCulture);
                        break;
                    default:
                        record.value = FormatValue(property.boxedValue);
                        break;
                }
                result.Add(record);
            }
        }
        return result.ToArray();
    }

    private static string FormatValue(object value)
    {
        switch (value)
        {
            case null: return "";
            case string text: return text;
            case Vector2 v: return Join(v.x, v.y);
            case Vector3 v: return Join(v.x, v.y, v.z);
            case Vector4 v: return Join(v.x, v.y, v.z, v.w);
            case Quaternion q: return Join(q.x, q.y, q.z, q.w);
            case Color c: return Join(c.r, c.g, c.b, c.a);
            case Rect r: return Join(r.x, r.y, r.width, r.height);
            case Bounds b: return FormatValue(b.center) + "," + FormatValue(b.size);
            case RectInt r: return FormattableString.Invariant($"{r.x},{r.y},{r.width},{r.height}");
            case BoundsInt b: return FormatValue(b.position) + "," + FormatValue(b.size);
            case Vector2Int v: return FormattableString.Invariant($"{v.x},{v.y}");
            case Vector3Int v: return FormattableString.Invariant($"{v.x},{v.y},{v.z}");
            case float f: return f.ToString("R", CultureInfo.InvariantCulture);
            case double d: return d.ToString("R", CultureInfo.InvariantCulture);
            case IFormattable formattable: return formattable.ToString(null, CultureInfo.InvariantCulture);
            default: return value.ToString();
        }
    }

    private static string Join(params float[] values)
    {
        return string.Join(",", values.Select(value => value.ToString("R", CultureInfo.InvariantCulture)));
    }

    private string[] PrefabSources(Object item)
    {
        var result = new List<string>();
        for (Object source = PrefabUtility.GetCorrespondingObjectFromSource(item);
             source != null; source = PrefabUtility.GetCorrespondingObjectFromSource(source))
        {
            string id = Reference(source);
            if (string.IsNullOrEmpty(id) || result.Contains(id))
            {
                break;
            }
            result.Add(id);
        }
        return result.ToArray();
    }

    private string Reference(Object value)
    {
        if (value == null)
        {
            return "";
        }
        if (!EditorUtility.IsPersistent(value))
        {
            return SceneId(value);
        }
        string path = AssetDatabase.GetAssetPath(value);
        GlobalObjectId globalId = GlobalObjectId.GetGlobalObjectIdSlow(value);
        string id = AssetDatabase.TryGetGUIDAndLocalFileIdentifier(value, out string guid, out long fileId)
            ? $"{guid}:{fileId.ToString(CultureInfo.InvariantCulture)}"
            : globalId.ToString();
        if (assets.ContainsKey(id))
        {
            return id;
        }
        var record = new AssetRecord
        {
            id = id,
            type = value.GetType().Name,
            name = value.name,
            path = path,
            sha256 = File.Exists(path) ? Hash(path) : "",
        };
        assets.Add(id, record);
        CaptureAsset(value, record);
        return id;
    }

    private static string SceneId(Object value) => GlobalObjectId.GetGlobalObjectIdSlow(value).ToString();

    private string CaptureGeneratedMesh(Mesh mesh, string ownerId, string property)
    {
        if (!generatedMeshes.TryGetValue(mesh, out string id))
        {
            id = ownerId + "#" + property;
            var record = new AssetRecord { id = id, type = "Mesh", name = mesh.name, path = "", sha256 = "" };
            assets.Add(id, record);
            generatedMeshes.Add(mesh, id);
            CaptureAsset(mesh, record);
        }
        return id;
    }

    private static IEnumerable<string> DescribeLoop(PlayerLoopSystem system, string prefix = "")
    {
        string name = prefix + (system.type == null ? "PlayerLoop" : system.type.Name);
        yield return name;
        foreach (PlayerLoopSystem child in system.subSystemList ?? Array.Empty<PlayerLoopSystem>())
        {
            foreach (string path in DescribeLoop(child, name + "/"))
            {
                yield return path;
            }
        }
    }

    private NavigationRecord CaptureNavigation(Scene scene, IEnumerable<Transform> transforms)
    {
        var surfaces = transforms.SelectMany(transform => transform.GetComponents<NavMeshSurface>())
            .Where(surface => surface.isActiveAndEnabled && surface.navMeshData != null).ToArray();
        if (surfaces.Length == 0)
        {
            return new NavigationRecord { vertices = Array.Empty<Vector3>(), indices = Array.Empty<int>(), areas = Array.Empty<int>() };
        }
        // The navigation API sees all loaded scenes, including unrelated additive scenes in the editor.
        var foreign = NavMeshSurface.activeSurfaces.Where(surface => surface.gameObject.scene != scene).ToArray();
        var instances = new List<NavMeshDataInstance>();
        try
        {
            foreach (NavMeshSurface surface in foreign)
            {
                surface.RemoveData();
            }
            NavMeshTriangulation mesh = NavMesh.CalculateTriangulation();
            if (mesh.indices.Length == 0)
            {
                // Some editor batch sessions do not register the loaded surfaces.
                foreach (var surface in surfaces)
                {
                    instances.Add(NavMesh.AddNavMeshData(surface.navMeshData, surface.transform.position, surface.transform.rotation));
                }
                mesh = NavMesh.CalculateTriangulation();
            }
            return new NavigationRecord
            {
                vertices = mesh.vertices, indices = mesh.indices, areas = mesh.areas,
                sources = surfaces.Select(surface => new NavigationSourceRecord
                {
                    surfaceId = SceneId(surface),
                    dataId = Reference(surface.navMeshData),
                }).ToArray(),
            };
        }
        finally
        {
            foreach (NavMeshDataInstance instance in instances)
            {
                instance.Remove();
            }
            foreach (NavMeshSurface surface in foreign)
            {
                surface.AddData();
            }
        }
    }

    private string Hash(string path)
    {
        if (!hashes.TryGetValue(path, out string hash))
        {
            using (var stream = File.OpenRead(path))
            using (var sha256 = SHA256.Create())
            {
                hash = BitConverter.ToString(sha256.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
            }
            hashes.Add(path, hash);
        }
        return hash;
    }

    private string Destination(string relative)
    {
        string path = Path.Combine(output, relative);
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        return path;
    }

    private void Copy(string source, string relative) => File.Copy(source, Destination(relative), true);

    private void WriteJson(string relative, object data) =>
        File.WriteAllText(Destination(relative), JsonUtility.ToJson(data) + "\n", new UTF8Encoding(false));

    [Serializable] private sealed class SceneRecord
    {
        public string path, guid;
        public string[] dependencies, prefabInstanceIds;
        public NodeRecord[] nodes;
        public NavigationRecord navigation;
    }

    [Serializable] private sealed class NodeRecord
    {
        public string id, name, parentId, tag, prefabRootId;
        public int sibling, layer;
        public bool activeSelf, activeInHierarchy;
        public Vector3 localPosition, localScale;
        public Quaternion localRotation;
        public string[] prefabSources;
        public PropertyRecord[] overrides;
        public ComponentRecord[] components;
    }

    [Serializable] private sealed class ComponentRecord
    {
        public string id, type;
        public string[] prefabSources;
        public int executionOrder;
        public PropertyRecord[] properties;
    }

    [Serializable] private sealed class PropertyRecord
    {
        public string path, type, value, referenceId, targetId;
    }

    [Serializable] private sealed class NavigationRecord
    {
        public Vector3[] vertices;
        public int[] indices, areas;
        public NavigationSourceRecord[] sources = Array.Empty<NavigationSourceRecord>();
    }

    [Serializable] private sealed class NavigationSourceRecord
    {
        public string surfaceId, dataId;
    }

    [Serializable] private sealed class EngineRecord
    {
        public string unityVersion;
        public float fixedSeconds, maximumDeltaSeconds;
        public Vector3 gravity;
        public string[] playerLoop;
    }

    [Serializable] private sealed class AssetRecord
    {
        public string id, type, name, path, sha256;
        public string dataFile = "", originalFile = "", metadataFile = "";
    }

    [Serializable] private sealed class Catalog
    {
        public AssetRecord[] assets;
        public string[] unresolved;
    }

    [Serializable] private sealed class CurveRecord { public AnimationCurve curve; }
    [Serializable] private sealed class GradientRecord { public Gradient gradient; }
}
