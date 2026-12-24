using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using TMPro;
using UnityEditor;
using UnityEngine;
using UnityEngine.UI;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private void CaptureSample(GameObject[] roots)
    {
        Camera camera = roots.SelectMany(root => root.GetComponentsInChildren<Camera>(true))
            .Single(item => item.isActiveAndEnabled && item.CompareTag("MainCamera"));
        MainCamera_Action follow = camera.GetComponent<MainCamera_Action>();
        Transform player = follow.target;
        Transform floor = GameSampleExporter.FindFloor(roots, player.position);
        Ray ray = new Ray(player.position, Vector3.down);
        RaycastHit hit = floor.GetComponents<Collider>()
            .Where(collider => collider.enabled && !collider.isTrigger)
            .Select(collider => collider.Raycast(ray, out RaycastHit result, Mathf.Infinity) ? result : default)
            .Where(result => result.collider != null).OrderBy(result => result.distance).First();
        CharacterController controller = player.GetComponent<CharacterController>();
        float previewOffsetY = hit.point.y - controller.bounds.min.y;
        Vector3 cameraOffset = Quaternion.Euler(follow.pitch, follow.yaw, 0) * follow.offset;

        var draws = new List<DrawRecord>();
        foreach (SkinnedMeshRenderer renderer in player.GetComponentsInChildren<SkinnedMeshRenderer>(false)
                     .Where(item => item.enabled))
        {
            string filename = WritePose($"sample/pose-{draws.Count}.jgm", renderer);
            draws.Add(CaptureDraw(renderer, renderer.sharedMesh, filename, "player"));
        }
        MeshRenderer floorRenderer = floor.GetComponent<MeshRenderer>();
        Mesh floorMesh = floor.GetComponent<MeshFilter>().sharedMesh;
        draws.Add(CaptureDraw(floorRenderer, floorMesh, assets[Reference(floorMesh)].dataFile, "floor"));
        Vector3 previewPosition = player.position + Vector3.up * previewOffsetY;
        foreach (MeshRenderer nearby in roots.SelectMany(root => root.GetComponentsInChildren<MeshRenderer>(false))
                     .Where(item => item != floorRenderer && item.enabled &&
                         item.name.StartsWith("cookie_high.", StringComparison.Ordinal) &&
                         Vector3.SqrMagnitude(item.bounds.ClosestPoint(previewPosition) - previewPosition) < 625))
        {
            Mesh mesh = nearby.GetComponent<MeshFilter>()?.sharedMesh;
            if (mesh != null)
            {
                draws.Add(CaptureDraw(nearby, mesh, assets[Reference(mesh)].dataFile, "nearbyFloor"));
            }
        }

        GameTimer timer = roots.SelectMany(root => root.GetComponentsInChildren<GameTimer>(true)).Single();
        WriteJson("sample.json", new SampleRecord
        {
            draws = draws.ToArray(),
            playerId = SceneId(player.gameObject),
            playerPosition = player.position,
            previewOffsetY = previewOffsetY,
            floorId = SceneId(floor.gameObject),
            floorHit = new FloorHit
            {
                colliderId = SceneId(hit.collider),
                position = hit.point,
                normal = hit.normal,
                distance = hit.distance,
                type = hit.collider.GetType().Name,
                center = hit.collider is BoxCollider box ? box.center : default,
                size = hit.collider is BoxCollider bounds ? bounds.size : default,
                meshId = hit.collider is MeshCollider meshCollider ? Reference(meshCollider.sharedMesh) : "",
                localToWorld = Columns(hit.collider.transform.localToWorldMatrix),
            },
            camera = new CameraRecord
            {
                id = SceneId(camera),
                authoredPosition = camera.transform.position,
                position = previewPosition + cameraOffset,
                rotation = camera.transform.rotation,
                orthographic = camera.orthographic,
                orthographicSize = camera.orthographicSize,
                fieldOfView = camera.fieldOfView,
                nearPlane = camera.nearClipPlane,
                farPlane = camera.farClipPlane,
            },
            glyphs = CaptureGlyphs(timer.timerText),
        });
    }

    private DrawRecord CaptureDraw(Renderer renderer, Mesh mesh, string filename, string role)
    {
        return new DrawRecord
        {
            id = SceneId(renderer),
            name = renderer.name,
            role = role,
            meshId = mesh != null && generatedMeshes.TryGetValue(mesh, out string generated) ? generated : Reference(mesh),
            meshFile = filename,
            castShadows = renderer.shadowCastingMode != UnityEngine.Rendering.ShadowCastingMode.Off &&
                          renderer.shadowCastingMode != UnityEngine.Rendering.ShadowCastingMode.ShadowsOnly,
            receiveShadows = renderer.receiveShadows,
            layer = renderer.gameObject.layer,
            localToWorld = Columns(renderer.localToWorldMatrix),
            materials = renderer.sharedMaterials.Select(CaptureSampleMaterial).ToArray(),
        };
    }

    private string WritePose(string file, SkinnedMeshRenderer renderer)
    {
        var posed = new Mesh();
        try
        {
            // Unity 6 compensates for the renderer's scale when useScale is true.
            // The exported localToWorld matrix applies the authored scene scale at draw time.
            renderer.BakeMesh(posed, useScale: true);
            WriteMesh(file, posed);
            return file;
        }
        finally
        {
            Object.DestroyImmediate(posed);
        }
    }

    private SampleMaterial CaptureSampleMaterial(Material material)
    {
        var result = new SampleMaterial { id = Reference(material) };
        if (material == null)
        {
            return result;
        }
        foreach (string color in new[] { "_BaseColor", "_Color" })
        {
            if (material.HasProperty(color))
            {
                result.color = material.GetColor(color);
                break;
            }
        }
        foreach (string name in new[] { "_BaseMap", "_MainTex" }.Concat(material.GetTexturePropertyNames()))
        {
            if (material.HasTexture(name) && material.GetTexture(name) is Texture2D texture)
            {
                string id = Reference(texture);
                AssetRecord record = assets[id];
                if (!string.Equals(Path.GetExtension(record.originalFile), ".png", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                result.textureId = id;
                result.textureFile = record.originalFile;
                result.scale = material.GetTextureScale(name);
                result.offset = material.GetTextureOffset(name);
                result.filter = texture.filterMode.ToString();
                result.wrapU = texture.wrapModeU.ToString();
                result.wrapV = texture.wrapModeV.ToString();
                result.srgb = (AssetImporter.GetAtPath(record.path) as TextureImporter)?.sRGBTexture ?? true;
                break;
            }
        }
        return result;
    }

    private GlyphRecord CaptureGlyphs(TMP_Text timer)
    {
        const string text = "02:29";
        TMP_FontAsset font = timer.font;
        Canvas canvas = timer.canvas.rootCanvas;
        CanvasScaler scaler = canvas.GetComponent<CanvasScaler>();
        Texture2D atlas = font.atlasTextures[0];
        const string atlasFile = "sample/timer-atlas.png";
        WriteAtlas(atlasFile, atlas);

        // The source text component provides the layout, including font metrics and character spacing.
        TMP_TextInfo info = timer.GetTextInfo(text);
        var quads = new List<GlyphQuad>();
        for (int i = 0; i < info.characterCount; ++i)
        {
            TMP_CharacterInfo character = info.characterInfo[i];
            if (!character.isVisible)
            {
                continue;
            }
            if (character.fontAsset != font || character.textElement.glyph.atlasIndex != 0)
            {
                throw new InvalidOperationException($"Unexpected atlas for '{character.character}' in {font.name}.");
            }
            quads.Add(new GlyphQuad
            {
                character = character.character.ToString(),
                bottomLeft = character.vertex_BL.position,
                topRight = character.vertex_TR.position,
                uvBottomLeft = character.vertex_BL.uv,
                uvTopRight = character.vertex_TR.uv,
                advance = character.xAdvance - character.origin,
            });
        }
        return new GlyphRecord
        {
            text = text,
            fontId = Reference(font),
            atlasId = Reference(atlas),
            atlasFile = atlasFile,
            color = timer.color,
            anchor = canvas.transform.InverseTransformPoint(timer.rectTransform.position),
            referenceResolution = scaler.referenceResolution,
            matchWidthOrHeight = scaler.matchWidthOrHeight,
            quads = quads.ToArray(),
        };
    }

    private void WriteAtlas(string relative, Texture2D atlas)
    {
        Color32[] pixels;
        if (atlas.isReadable)
        {
            pixels = atlas.GetPixels32();
        }
        else
        {
            // This project's static TMP atlases store their uncompressed Alpha8 data inline.
            // Decode the original serialized bytes so batch export also works with -nographics.
            string path = AssetDatabase.GetAssetPath(atlas);
            AssetDatabase.TryGetGUIDAndLocalFileIdentifier(atlas, out string _, out long localId);
            string header = "--- !u!28 &" + localId.ToString(CultureInfo.InvariantCulture);
            string data = File.ReadLines(path).SkipWhile(line => line != header).Skip(1)
                .TakeWhile(line => !line.StartsWith("---", StringComparison.Ordinal))
                .FirstOrDefault(line => line.StartsWith("  _typelessdata: ", StringComparison.Ordinal));
            const int offset = 17;
            if (atlas.format != TextureFormat.Alpha8 || data == null || data.Length - offset != atlas.width * atlas.height * 2)
            {
                throw new InvalidOperationException($"Cannot decode Alpha8 atlas {path} ({localId}, {atlas.format}).");
            }
            pixels = new Color32[atlas.width * atlas.height];
            for (int i = 0; i < pixels.Length; ++i)
            {
                byte alpha = (byte)((Hex(data[offset + i * 2]) << 4) | Hex(data[offset + i * 2 + 1]));
                pixels[i] = new Color32(255, 255, 255, alpha);
            }
        }
        var rgba = new Texture2D(atlas.width, atlas.height, TextureFormat.RGBA32, false, true);
        try
        {
            rgba.SetPixels32(pixels);
            File.WriteAllBytes(Destination(relative), rgba.EncodeToPNG());
        }
        finally
        {
            Object.DestroyImmediate(rgba);
        }
    }

    private static int Hex(char c)
    {
        return c <= '9' ? c - '0' : (c | 32) - 'a' + 10;
    }

    private static Vector4[] Columns(Matrix4x4 matrix) =>
        Enumerable.Range(0, 4).Select(matrix.GetColumn).ToArray();

    [Serializable] private sealed class SampleRecord
    {
        public string playerId, floorId;
        public Vector3 playerPosition;
        public float previewOffsetY;
        public DrawRecord[] draws;
        public CameraRecord camera;
        public FloorHit floorHit;
        public GlyphRecord glyphs;
    }

    [Serializable] private sealed class DrawRecord
    {
        public string id, name, role, meshId, meshFile;
        public bool castShadows, receiveShadows;
        public int layer;
        public Vector4[] localToWorld;
        public SampleMaterial[] materials;
    }

    [Serializable] private sealed class SampleMaterial
    {
        public string id, textureId = "", textureFile = "", filter = "", wrapU = "", wrapV = "";
        public Color color = Color.white;
        public Vector2 scale = Vector2.one, offset;
        public bool srgb;
    }

    [Serializable] private sealed class CameraRecord
    {
        public string id;
        public Vector3 authoredPosition, position;
        public Quaternion rotation;
        public bool orthographic;
        public float orthographicSize, fieldOfView, nearPlane, farPlane;
    }

    [Serializable] private sealed class FloorHit
    {
        public string colliderId, meshId, type;
        public Vector3 position, normal, center, size;
        public float distance;
        public Vector4[] localToWorld;
    }

    [Serializable] private sealed class GlyphRecord
    {
        public string text, fontId, atlasId, atlasFile;
        public Color color;
        public Vector2 anchor, referenceResolution;
        public float matchWidthOrHeight;
        public GlyphQuad[] quads;
    }

    [Serializable] private sealed class GlyphQuad
    {
        public string character;
        public Vector3 bottomLeft, topRight;
        public Vector4 uvBottomLeft, uvTopRight;
        public float advance;
    }
}
