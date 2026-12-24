using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

public static class GameSampleExporter
{
    private const string ScenePath = "Assets/Scenes/Game.unity";
    private const string OutputArgument = "-jelly-export-root";

    [MenuItem("Tools/JellyGame/Export Game Sample")]
    public static void ExportFromMenu()
    {
        string output = EditorUtility.OpenFolderPanel("Select JellyGame-OpenGL/content", "", "");
        if (!string.IsNullOrEmpty(output))
        {
            Export(output);
        }
    }

    public static void ExportBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, OutputArgument);
        if (index < 0 || index + 1 >= args.Length || string.IsNullOrWhiteSpace(args[index + 1]))
        {
            throw new ArgumentException($"Specify {OutputArgument} followed by the output directory.");
        }

        Export(args[index + 1]);
    }

    private static void Export(string output)
    {
        Scene scene = SceneManager.GetSceneByPath(ScenePath);
        bool openedHere = !scene.isLoaded;
        if (openedHere)
        {
            scene = EditorSceneManager.OpenScene(ScenePath, OpenSceneMode.Additive);
        }

        try
        {
            if (scene.isDirty)
            {
                throw new InvalidOperationException($"Save {ScenePath} before exporting its scene data.");
            }

            GameObject[] roots = scene.GetRootGameObjects();
            Camera camera = roots.SelectMany(root => root.GetComponentsInChildren<Camera>(true))
                .Single(item => item.isActiveAndEnabled && item.CompareTag("MainCamera"));
            MainCamera_Action follow = camera.GetComponent<MainCamera_Action>();
            Transform player = follow != null ? follow.target : null;
            if (player == null || player.gameObject.scene != scene)
            {
                throw new InvalidOperationException("The main camera has no player follow target in Game.unity.");
            }

            Transform floor = FindFloor(roots, player.position);
            var nodes = new HashSet<Transform>(player.GetComponentsInChildren<Transform>(true));
            AddAncestors(nodes, player);
            AddAncestors(nodes, camera.transform);
            AddAncestors(nodes, floor);
            foreach (SkinnedMeshRenderer renderer in player.GetComponentsInChildren<SkinnedMeshRenderer>(true))
            {
                AddAncestors(nodes, renderer.rootBone);
                foreach (Transform bone in renderer.bones)
                {
                    AddAncestors(nodes, bone);
                }
            }

            var assetCatalog = new AssetCatalog();
            string sceneGuid = AssetDatabase.AssetPathToGUID(ScenePath);
            var sceneData = new SceneData
            {
                scenePath = ScenePath,
                sceneGuid = sceneGuid,
                playerId = GetNodeId(player),
                floorId = GetNodeId(floor),
                camera = new CameraData
                {
                    nodeId = GetNodeId(camera.transform),
                    orthographic = camera.orthographic,
                    orthographicSize = camera.orthographicSize,
                    fieldOfView = camera.fieldOfView,
                    nearClipPlane = camera.nearClipPlane,
                    farClipPlane = camera.farClipPlane,
                    cullingMask = camera.cullingMask,
                    viewport = camera.rect,
                    clearFlags = camera.clearFlags.ToString(),
                    backgroundColor = camera.backgroundColor,
                },
                nodes = nodes.Select(node => CaptureNode(node, assetCatalog))
                    .OrderBy(node => node.id, StringComparer.Ordinal).ToArray(),
            };
            var assetData = new AssetData
            {
                sceneGuid = sceneGuid,
                assets = assetCatalog.Entries.OrderBy(entry => entry.id, StringComparer.Ordinal).ToArray(),
            };

            string sceneFile = Path.Combine(output, "scenes", "game-sample.scene.json");
            string assetFile = Path.Combine(output, "assets", "game-sample.assets.json");
            WriteJson(sceneFile, sceneData);
            WriteJson(assetFile, assetData);
            Debug.Log($"Exported Game sample: {sceneData.nodes.Length} scene nodes, {assetData.assets.Length} assets. Floor: {floor.name}");
        }
        finally
        {
            if (openedHere)
            {
                EditorSceneManager.CloseScene(scene, true);
            }
        }
    }

    internal static Transform FindFloor(IEnumerable<GameObject> roots, Vector3 spawnPosition)
    {
        var ray = new Ray(spawnPosition, Vector3.down);
        Transform closest = null;
        float distance = float.PositiveInfinity;
        Physics.SyncTransforms();
        IEnumerable<Collider> candidates = roots.SelectMany(root => root.GetComponentsInChildren<Collider>(false))
            .Where(collider => collider.enabled && !collider.isTrigger &&
                collider.name.StartsWith("cookie_high.", StringComparison.Ordinal) &&
                collider.GetComponent<MeshRenderer>() != null)
            .OrderBy(collider => GetNodeId(collider.transform), StringComparer.Ordinal);
        foreach (Collider collider in candidates)
        {
            if (collider.Raycast(ray, out RaycastHit hit, distance) && hit.distance < distance)
            {
                closest = collider.transform;
                distance = hit.distance;
            }
        }

        return closest != null ? closest :
            throw new InvalidOperationException($"No cookie floor collider found below the player at {spawnPosition}.");
    }

    private static void AddAncestors(HashSet<Transform> nodes, Transform node)
    {
        for (; node != null; node = node.parent)
        {
            nodes.Add(node);
        }
    }

    private static string GetNodeId(Transform node)
    {
        return node != null ? GlobalObjectId.GetGlobalObjectIdSlow(node.gameObject).ToString() : "";
    }

    private static NodeData CaptureNode(Transform node, AssetCatalog assets)
    {
        var renderers = new List<RendererData>();
        foreach (Renderer renderer in node.GetComponents<Renderer>())
        {
            Mesh mesh = null;
            var skinned = renderer as SkinnedMeshRenderer;
            if (skinned != null)
            {
                mesh = skinned.sharedMesh;
            }
            else if (renderer is MeshRenderer && node.TryGetComponent(out MeshFilter filter))
            {
                mesh = filter.sharedMesh;
            }

            if (mesh != null)
            {
                renderers.Add(new RendererData
                {
                    type = renderer.GetType().Name,
                    enabled = renderer.enabled,
                    meshId = assets.Register(mesh),
                    materialIds = renderer.sharedMaterials.Select(assets.Register).ToArray(),
                    rootBoneId = skinned != null ? GetNodeId(skinned.rootBone) : "",
                    boneIds = skinned != null ? skinned.bones.Select(GetNodeId).ToArray() : Array.Empty<string>(),
                });
            }
        }

        GameObject item = node.gameObject;
        return new NodeData
        {
            id = GetNodeId(node),
            parentId = GetNodeId(node.parent),
            name = item.name,
            tag = item.tag,
            layer = item.layer,
            siblingIndex = node.GetSiblingIndex(),
            activeSelf = item.activeSelf,
            activeInHierarchy = item.activeInHierarchy,
            prefabAssetPath = PrefabUtility.GetPrefabAssetPathOfNearestInstanceRoot(item) ?? "",
            localPosition = node.localPosition,
            localRotation = node.localRotation,
            localScale = node.localScale,
            renderers = renderers.ToArray(),
        };
    }

    private static void WriteJson(string path, object data)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        File.WriteAllText(path, JsonUtility.ToJson(data, true) + "\n", new UTF8Encoding(false));
    }

    private sealed class AssetCatalog
    {
        private readonly Dictionary<string, AssetEntry> entries = new Dictionary<string, AssetEntry>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> hashes = new Dictionary<string, string>(StringComparer.Ordinal);

        public IEnumerable<AssetEntry> Entries => entries.Values;

        public string Register(Object asset)
        {
            if (asset == null)
            {
                return "";
            }

            string path = AssetDatabase.GetAssetPath(asset);
            if (!AssetDatabase.TryGetGUIDAndLocalFileIdentifier(asset, out string guid, out long localId) ||
                string.IsNullOrEmpty(path))
            {
                throw new InvalidOperationException($"Cannot identify {asset.GetType().Name} '{asset.name}' at '{path}'.");
            }

            string localFileId = localId.ToString(CultureInfo.InvariantCulture);
            string id = $"{guid}:{localFileId}";
            if (entries.ContainsKey(id))
            {
                return id;
            }

            var entry = new AssetEntry
            {
                id = id,
                guid = guid,
                localFileId = localFileId,
                name = asset.name,
                type = asset.GetType().Name,
                path = path,
                sha256 = GetSourceHash(path),
            };
            entries.Add(id, entry);

            if (asset is Material material)
            {
                entry.shaderId = Register(material.shader);
                entry.textures = material.GetTexturePropertyNames().OrderBy(name => name, StringComparer.Ordinal)
                    .Select(name => new TextureBinding
                    {
                        property = name,
                        textureId = Register(material.GetTexture(name)),
                        scale = material.GetTextureScale(name),
                        offset = material.GetTextureOffset(name),
                    })
                    .Where(binding => binding.textureId.Length != 0).ToArray();
            }

            return id;
        }

        private string GetSourceHash(string path)
        {
            if (hashes.TryGetValue(path, out string hash))
            {
                return hash;
            }

            string sourceFile = Path.Combine(Path.GetDirectoryName(Application.dataPath), path);
            hash = "";
            if (File.Exists(sourceFile))
            {
                using (var stream = File.OpenRead(sourceFile))
                using (var sha = SHA256.Create())
                {
                    hash = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                }
            }

            hashes.Add(path, hash);
            return hash;
        }
    }

    [Serializable] private sealed class SceneData
    {
        public int schemaVersion = 1;
        public string scenePath, sceneGuid, playerId, floorId;
        public string coordinateSystem = "Unity";
        public CameraData camera;
        public NodeData[] nodes;
    }

    [Serializable] private sealed class CameraData
    {
        public string nodeId, clearFlags;
        public bool orthographic;
        public float orthographicSize, fieldOfView, nearClipPlane, farClipPlane;
        public int cullingMask;
        public Rect viewport;
        public Color backgroundColor;
    }

    [Serializable] private sealed class NodeData
    {
        public string id, parentId, name, tag, prefabAssetPath;
        public int layer, siblingIndex;
        public bool activeSelf, activeInHierarchy;
        public Vector3 localPosition, localScale;
        public Quaternion localRotation;
        public RendererData[] renderers;
    }

    [Serializable] private sealed class RendererData
    {
        public string type, meshId, rootBoneId;
        public bool enabled;
        public string[] materialIds, boneIds;
    }

    [Serializable] private sealed class AssetData
    {
        public int schemaVersion = 1;
        public string sceneGuid;
        public AssetEntry[] assets;
    }

    [Serializable] private sealed class AssetEntry
    {
        public string id, guid, localFileId, name, type, path, sha256;
        public string shaderId = "";
        public TextureBinding[] textures = Array.Empty<TextureBinding>();
    }

    [Serializable] private sealed class TextureBinding
    {
        public string property, textureId;
        public Vector2 scale, offset;
    }
}
