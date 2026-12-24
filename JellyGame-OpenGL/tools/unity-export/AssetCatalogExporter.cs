using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Animations;
using UnityEngine;
using UnityEngine.Audio;
using UnityEngine.Rendering;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private bool includeEmbeddedTextures;

    private void CaptureAsset(Object asset, AssetRecord record)
    {
        string path = record.path;
        string stem = "data/" + record.id.Replace(':', '_');
        string extension = Path.GetExtension(path).ToLowerInvariant();
        if (path.StartsWith("Assets/", StringComparison.Ordinal) && File.Exists(path) &&
            (asset is AudioClip || asset is AudioMixer || asset is Texture2D || asset is Cubemap || asset is Sprite ||
                asset is Font || asset is TMPro.TMP_FontAsset || asset is UnityEngine.AI.NavMeshData ||
                asset is TextAsset && extension == ".csv" ||
                extension == ".fbx" || extension == ".anim" || extension == ".controller" ||
                extension == ".overridecontroller"))
        {
            record.originalFile = "source/" + path;
            if (sourceCopies.Add(record.originalFile))
            {
                Copy(path, record.originalFile);
            }
        }
        if (path.StartsWith("Assets/", StringComparison.Ordinal) && File.Exists(path + ".meta"))
        {
            record.metadataFile = "source/" + path + ".meta";
            if (sourceCopies.Add(record.metadataFile))
            {
                Copy(path + ".meta", record.metadataFile);
            }
        }

        switch (asset)
        {
            case Mesh mesh:
                record.dataFile = stem + ".jgm";
                WriteMesh(record.dataFile, mesh);
                break;
            case AnimationClip clip:
                record.dataFile = stem + ".json";
                CaptureClip(record.dataFile, clip);
                break;
            case Sprite sprite:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, new SpriteRecord
                {
                    textureId = Reference(sprite.texture),
                    rect = sprite.rect,
                    pivot = sprite.pivot,
                    border = sprite.border,
                    pixelsPerUnit = sprite.pixelsPerUnit,
                    vertices = sprite.vertices,
                    uv = sprite.uv,
                    indices = sprite.triangles.Select(index => (int)index).ToArray(),
                });
                break;
            case Texture2D texture:
                record.dataFile = stem + ".json";
                var importer = AssetImporter.GetAtPath(path) as TextureImporter;
                bool srgb = importer != null ? importer.sRGBTexture :
                    UnityEngine.Experimental.Rendering.GraphicsFormatUtility.IsSRGBFormat(texture.graphicsFormat);
                string decodedFile = "";
                if (includeEmbeddedTextures && path == "Resources/unity_builtin_extra" && string.IsNullOrEmpty(record.originalFile))
                {
                    decodedFile = stem + ".png";
                    DecodeEmbeddedTexture(texture, decodedFile, srgb);
                }
                WriteJson(record.dataFile, new TextureRecord
                {
                    width = texture.width,
                    height = texture.height,
                    mipCount = texture.mipmapCount,
                    filter = texture.filterMode.ToString(),
                    wrapU = texture.wrapModeU.ToString(),
                    wrapV = texture.wrapModeV.ToString(),
                    format = texture.format.ToString(),
                    srgb = srgb, decodedFile = decodedFile,
                    alphaSource = importer != null ? importer.alphaSource.ToString() : "",
                    alphaIsTransparency = importer != null && importer.alphaIsTransparency,
                });
                break;
            case Material material:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, CaptureMaterial(material));
                break;
            case RuntimeAnimatorController controller:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, new AnimatorRecord
                {
                    clipIds = controller.animationClips.Select(Reference).Distinct().ToArray(),
                    properties = CaptureProperties(controller, path + " " + record.id),
                });
                break;
            case AudioMixerGroup group:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, new MixerGroupRecord
                {
                    mixerId = Reference(group.audioMixer),
                    properties = CaptureProperties(group, path + " " + record.id),
                });
                break;
            case TMPro.TMP_FontAsset font:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, new FontRecord
                {
                    atlasIds = font.atlasTextures.Select(Reference).ToArray(),
                    properties = CaptureProperties(font, path + " " + record.id),
                });
                break;
            case AnimatorState _:
            case AnimatorStateMachine _:
            case AnimatorTransitionBase _:
            case BlendTree _:
            case StateMachineBehaviour _:
            case AudioMixer _:
            case AudioMixerSnapshot _:
                record.dataFile = stem + ".json";
                WriteJson(record.dataFile, new SerializedAssetRecord
                {
                    properties = CaptureProperties(asset, path + " " + record.id),
                });
                break;
        }
    }

    private void DecodeEmbeddedTexture(Texture2D source, string file, bool srgb)
    {
        var before = RenderTexture.active;
        bool srgbWrite = GL.sRGBWrite;
        var target = RenderTexture.GetTemporary(source.width, source.height, 0,
            RenderTextureFormat.ARGB32, srgb ? RenderTextureReadWrite.sRGB : RenderTextureReadWrite.Linear);
        var decoded = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, !srgb);
        try
        {
            GL.sRGBWrite = srgb;
            Graphics.Blit(source, target);
            RenderTexture.active = target;
            decoded.ReadPixels(new Rect(0, 0, source.width, source.height), 0, 0);
            File.WriteAllBytes(Destination(file), decoded.EncodeToPNG());
        }
        finally
        {
            GL.sRGBWrite = srgbWrite;
            RenderTexture.active = before;
            RenderTexture.ReleaseTemporary(target);
            Object.DestroyImmediate(decoded);
        }
    }

    private void CaptureClip(string relative, AnimationClip clip)
    {
        WriteJson(relative, new ClipRecord
        {
            frameRate = clip.frameRate,
            length = clip.length,
            wrapMode = clip.wrapMode.ToString(),
            looping = clip.isLooping,
            curves = AnimationUtility.GetCurveBindings(clip).Select(binding => new BindingRecord
            {
                path = binding.path,
                property = binding.propertyName,
                targetType = binding.type.FullName,
                curve = AnimationUtility.GetEditorCurve(clip, binding),
            }).ToArray(),
            objectCurves = AnimationUtility.GetObjectReferenceCurveBindings(clip).Select(binding => new BindingRecord
            {
                path = binding.path,
                property = binding.propertyName,
                targetType = binding.type.FullName,
                objectKeys = AnimationUtility.GetObjectReferenceCurve(clip, binding).Select(key => new ObjectKeyRecord
                {
                    time = key.time,
                    id = Reference(key.value),
                }).ToArray(),
            }).ToArray(),
            events = AnimationUtility.GetAnimationEvents(clip).Select(item => new AnimationEventRecord
            {
                time = item.time,
                function = item.functionName,
                stringValue = item.stringParameter,
                floatValue = item.floatParameter,
                intValue = item.intParameter,
                assetId = Reference(item.objectReferenceParameter),
                messageOptions = item.messageOptions.ToString(),
            }).ToArray(),
        });
    }

    private MaterialRecord CaptureMaterial(Material material)
    {
        Shader shader = material.shader;
        var result = new MaterialRecord
        {
            shaderId = Reference(shader),
            renderQueue = material.renderQueue,
            keywords = material.shaderKeywords,
        };
        var values = new List<MaterialProperty>();
        for (int i = 0; shader != null && i < shader.GetPropertyCount(); ++i)
        {
            string name = shader.GetPropertyName(i);
            ShaderPropertyType type = shader.GetPropertyType(i);
            var item = new MaterialProperty { name = name, type = type.ToString() };
            switch (type)
            {
                case ShaderPropertyType.Texture:
                    item.textureId = Reference(material.GetTexture(name));
                    item.scale = material.GetTextureScale(name);
                    item.offset = material.GetTextureOffset(name);
                    break;
                case ShaderPropertyType.Color: item.value = material.GetColor(name); break;
                case ShaderPropertyType.Vector: item.value = material.GetVector(name); break;
                case ShaderPropertyType.Int: item.value.x = material.GetInteger(name); break;
                default: item.value.x = material.GetFloat(name); break;
            }
            // Unity's built-in particle material uses Infinity for a disabled camera fade.
            // Keep the original token as metadata without writing a non-standard JSON number.
            for (int component = 0; component < 4; ++component)
            {
                float value = item.value[component];
                if (float.IsNaN(value) || float.IsInfinity(value))
                {
                    item.nonFiniteComponents ??= new string[4];
                    item.nonFiniteComponents[component] = value.ToString(System.Globalization.CultureInfo.InvariantCulture);
                    item.value[component] = 0;
                }
            }
            values.Add(item);
        }
        result.properties = values.ToArray();
        return result;
    }

    // JGM1 stores the editor-imported mesh in Unity space. C++ owns the handedness change.
    private void WriteMesh(string relative, Mesh mesh)
    {
        using (var writer = new BinaryWriter(File.Create(Destination(relative))))
        {
            writer.Write(0x314D474A);
            WriteArray(writer, mesh.vertices, WriteVector);
            WriteArray(writer, mesh.normals, WriteVector);
            WriteArray(writer, mesh.tangents, WriteVector);
            var uv = new List<Vector4>();
            for (int channel = 0; channel < 8; ++channel)
            {
                mesh.GetUVs(channel, uv);
                WriteArray(writer, uv, WriteVector);
            }
            WriteArray(writer, mesh.colors, (file, value) => WriteVector(file, (Vector4)value));
            writer.Write(mesh.subMeshCount);
            for (int submesh = 0; submesh < mesh.subMeshCount; ++submesh)
            {
                writer.Write((int)mesh.GetTopology(submesh));
                WriteArray(writer, mesh.GetIndices(submesh), (file, index) => file.Write(index));
            }
            WriteArray(writer, mesh.bindposes, (file, matrix) =>
            {
                for (int column = 0; column < 4; ++column)
                {
                    WriteVector(file, matrix.GetColumn(column));
                }
            });
            var counts = mesh.GetBonesPerVertex();
            writer.Write(counts.Length);
            foreach (byte count in counts)
            {
                writer.Write(count);
            }
            var weights = mesh.GetAllBoneWeights();
            writer.Write(weights.Length);
            foreach (BoneWeight1 weight in weights)
            {
                writer.Write(weight.boneIndex);
                writer.Write(weight.weight);
            }
            writer.Write(mesh.blendShapeCount);
            if (mesh.blendShapeCount > 0)
            {
                var positions = new Vector3[mesh.vertexCount];
                var normals = new Vector3[mesh.vertexCount];
                var tangents = new Vector3[mesh.vertexCount];
                for (int shape = 0; shape < mesh.blendShapeCount; ++shape)
                {
                    writer.Write(mesh.GetBlendShapeName(shape));
                    int frames = mesh.GetBlendShapeFrameCount(shape);
                    writer.Write(frames);
                    for (int frame = 0; frame < frames; ++frame)
                    {
                        writer.Write(mesh.GetBlendShapeFrameWeight(shape, frame));
                        mesh.GetBlendShapeFrameVertices(shape, frame, positions, normals, tangents);
                        WriteArray(writer, positions, WriteVector);
                        WriteArray(writer, normals, WriteVector);
                        WriteArray(writer, tangents, WriteVector);
                    }
                }
            }
        }
    }

    private static void WriteArray<T>(BinaryWriter writer, IReadOnlyList<T> values, Action<BinaryWriter, T> write)
    {
        writer.Write(values.Count);
        foreach (T value in values)
        {
            write(writer, value);
        }
    }

    private static void WriteVector(BinaryWriter writer, Vector3 v)
    {
        writer.Write(v.x);
        writer.Write(v.y);
        writer.Write(v.z);
    }

    private static void WriteVector(BinaryWriter writer, Vector4 v)
    {
        writer.Write(v.x);
        writer.Write(v.y);
        writer.Write(v.z);
        writer.Write(v.w);
    }

    [Serializable] private sealed class SpriteRecord
    {
        public string textureId;
        public Rect rect;
        public Vector2 pivot;
        public Vector4 border;
        public float pixelsPerUnit;
        public Vector2[] vertices, uv;
        public int[] indices;
    }

    [Serializable] private sealed class TextureRecord
    {
        public int width, height, mipCount;
        public string filter, wrapU, wrapV, format, alphaSource, decodedFile;
        public bool srgb, alphaIsTransparency;
    }

    [Serializable] private sealed class MaterialProperty
    {
        public string name, type, textureId;
        public string[] nonFiniteComponents;
        public Vector4 value;
        public Vector2 scale, offset;
    }

    [Serializable] private sealed class MaterialRecord
    {
        public string shaderId;
        public int renderQueue;
        public string[] keywords;
        public MaterialProperty[] properties;
    }

    [Serializable] private sealed class ClipRecord
    {
        public float frameRate, length;
        public bool looping;
        public string wrapMode;
        public BindingRecord[] curves, objectCurves;
        public AnimationEventRecord[] events;
    }

    [Serializable] private sealed class BindingRecord
    {
        public string path, property, targetType;
        public AnimationCurve curve;
        public ObjectKeyRecord[] objectKeys;
    }

    [Serializable] private sealed class ObjectKeyRecord
    {
        public float time;
        public string id;
    }

    [Serializable] private sealed class AnimationEventRecord
    {
        public float time, floatValue;
        public int intValue;
        public string function, stringValue, assetId, messageOptions;
    }

    [Serializable] private sealed class AnimatorRecord
    {
        public string[] clipIds;
        public PropertyRecord[] properties;
    }

    [Serializable] private sealed class MixerGroupRecord
    {
        public string mixerId;
        public PropertyRecord[] properties;
    }

    [Serializable] private sealed class SerializedAssetRecord { public PropertyRecord[] properties; }

    [Serializable] private sealed class FontRecord
    {
        public string[] atlasIds;
        public PropertyRecord[] properties;
    }
}
