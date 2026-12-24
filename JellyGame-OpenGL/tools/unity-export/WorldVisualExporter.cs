using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Animations;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.UI;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    public static void ExportVisualBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-jelly-stage4-root");
        if (index < 0 || index + 1 == args.Length)
        {
            throw new ArgumentException("Specify -jelly-stage4-root followed by the output directory.");
        }
        bool references = args.Contains("-jelly-stage4-reference");
        var exporter = new StageOneExporter(args[index + 1]) { includeEmbeddedTextures = true };
        exporter.ExportPlay(true, true, references);
    }

    private VisualRecord CaptureVisuals(GameObject[] roots, Camera camera, MainCamera_Action follow,
        PlayerController logic, SkinnedMeshRenderer renderer, DataManager data, bool renderReferences)
    {
        var sun = RenderSettings.sun ?? FindPlayComponents<Light>(roots).Single(light => light.type == LightType.Directional);
        var pipeline = GraphicsSettings.currentRenderPipeline as UniversalRenderPipelineAsset;
        var overview = FindPlayComponents<TopDownCameraFollow>(roots).Single();
        var minimapCamera = overview.GetComponent<Camera>();
        var minimapImage = FindPlayComponents<RawImage>(roots).Single(item => item.texture == minimapCamera.targetTexture);
        var arrow = FindPlayComponents<MinimapArrow>(roots).Single();
        var volumes = roots.SelectMany(root => root.GetComponentsInChildren<Volume>(true)).ToArray();
        var lensVolume = volumes.FirstOrDefault(item =>
            item.sharedProfile != null && item.sharedProfile.TryGet<LensDistortion>(out _));
        var lens = new LensRecord();
        if (lensVolume != null && lensVolume.sharedProfile.TryGet(out LensDistortion distortion))
        {
            lens = new LensRecord
            {
                enabled = lensVolume.isActiveAndEnabled && distortion.active && distortion.intensity.overrideState &&
                    camera.GetUniversalAdditionalCameraData().renderPostProcessing,
                intensity = distortion.intensity.value,
                axis = new Vector2(distortion.xMultiplier.value, distortion.yMultiplier.value),
                center = distortion.center.value,
                scale = distortion.scale.value,
            };
        }
        Animator animator = logic.jellyAnimator;
        var animation = animator.runtimeAnimatorController.animationClips.Distinct().ToDictionary(clip => clip.name);
        var idle = animation["HeartBear_Idle"];
        var walk = animation["HeartBearJelly_Walking"];
        var jump = animation["HeartBear_JumpingFixed"];
        var output = new VisualRecord
        {
            unityVersion = Application.unityVersion,
            cameraMask = camera.cullingMask,
            orthographic = camera.orthographic,
            perspectiveFov = camera.fieldOfView,
            clearFlags = (int)camera.clearFlags,
            clearColor = camera.backgroundColor,
            lightDirection = -sun.transform.forward, lightColor = sun.color.linear,
            lightIntensity = sun.intensity, shadowStrength = sun.shadowStrength,
            shadowBias = sun.shadowBias, shadowNormalBias = sun.shadowNormalBias,
            shadowResolution = pipeline != null ? pipeline.mainLightShadowmapResolution : 2048,
            shadowDistance = pipeline != null ? pipeline.shadowDistance : 50,
            shadowSplits = pipeline == null ? new float[0] : GetCascadeSplits(pipeline),
            softShadows = sun.shadows == LightShadows.Soft,
            ambientSky = RenderSettings.ambientSkyColor.linear * RenderSettings.ambientIntensity,
            ambientGround = RenderSettings.ambientGroundColor.linear * RenderSettings.ambientIntensity,
            ambientProbe = PackAmbientProbe(RenderSettings.ambientProbe),
            reflectionIntensity = RenderSettings.reflectionIntensity,
            sky = CaptureSky(RenderSettings.skybox),
            lens = lens,
            post = CapturePost(pipeline, camera),
            playerLightness = logic.GetComponent<PlayerColorVisual>()?.baseColor02Lightness ?? 0.6f,
            playerTransitions = CapturePlayerTransitions(animator, new[] { idle, walk, jump }),
            minimap = CaptureMinimap(roots, minimapCamera, overview, minimapImage, arrow),
            idle = CaptureMotion(animator, renderer, idle, 30),
            walk = CaptureMotion(animator, renderer, walk, 30),
            jump = CaptureMotion(animator, renderer, jump, 30),
            cloth = CaptureCloth(renderer, renderReferences),
        };
        output.cases = MakeComparisonCases(roots, follow, data, idle, jump);
        var water = GameObject.CreatePrimitive(PrimitiveType.Plane);
        Material waterMaterial = null;
        Mesh waterMesh = null;
        try
        {
            var center = output.cases[0].position + new Vector3(5, 1.6f, 0);
            water.transform.position = new Vector3(0, center.y, 0);
            var filter = water.GetComponent<MeshFilter>();
            waterMesh = Object.Instantiate(filter.sharedMesh);
            waterMesh.name = "Stage 4 Water Comparison Plane";
            // This graph feeds world X/Z directly into its object-space vertex output.
            // Bake those two axes into the fixture so the original material remains visible.
            var vertices = waterMesh.vertices;
            for (int index = 0; index < vertices.Length; ++index)
            {
                vertices[index].x = vertices[index].x * 0.6f + center.x;
                vertices[index].z = vertices[index].z * 0.5f + center.z;
            }
            waterMesh.vertices = vertices;
            waterMesh.RecalculateBounds();
            filter.sharedMesh = waterMesh;
            var surface = water.GetComponent<MeshRenderer>();
            Material source = AssetDatabase.LoadAssetAtPath<Material>("Assets/Shaders/WaterShaderGraph.mat");
            surface.sharedMaterial = source;
            output.waterProbe = CaptureDraw(surface, waterMesh, PlayMeshFile(waterMesh, "visual-water"), "water fixture");
            waterMaterial = new Material(source) { renderQueue = (int)RenderQueue.Transparent };
            surface.sharedMaterial = waterMaterial;
            water.SetActive(false);
            if (renderReferences)
            {
                WriteUnityReferences(camera, minimapCamera, overview, arrow, animator, follow, output.cases, idle, jump,
                    water, renderer, data.initialViewColor, output.playerLightness);
            }
        }
        finally
        {
            Object.DestroyImmediate(water);
            Object.DestroyImmediate(waterMaterial);
            Object.DestroyImmediate(waterMesh);
        }
        Debug.Log($"Stage 4 visuals: minimap {output.minimap.width}x{output.minimap.height}, camera masks " +
            $"{output.cameraMask}/{output.minimap.mask}, {output.cloth.distances.Length} cloth render vertices, " +
            $"{output.cloth.sourceCount} cloth coefficients.");
        return output;
    }

    private static TransitionRecord[] CapturePlayerTransitions(Animator animator, AnimationClip[] clips)
    {
        var controller = animator.runtimeAnimatorController as AnimatorController;
        var states = controller == null ? new AnimatorState[0] :
            controller.layers[0].stateMachine.states.Select(child => child.state).ToArray();
        return clips.Select(clip =>
        {
            var state = states.FirstOrDefault(candidate => candidate.motion == clip);
            return new TransitionRecord
            {
                looping = clip.isLooping,
                blendSeconds = state == null || state.transitions.Length == 0 ? 0 :
                    state.transitions.Select(transition =>
                        transition.duration * (transition.hasFixedDuration ? 1 : clip.length)).Max(),
                exitSeconds = state == null || state.transitions.Length == 0 ? 0 :
                    state.transitions.Where(transition => transition.hasExitTime)
                        .Select(transition => Mathf.Clamp01(transition.exitTime) * clip.length).DefaultIfEmpty(0).Min(),
            };
        }).ToArray();
    }

    private static Vector4[] PackAmbientProbe(SphericalHarmonicsL2 probe)
    {
        var terms = new Vector4[7];
        for (int channel = 0; channel < 3; ++channel)
        {
            terms[channel] = new Vector4(probe[channel, 3], probe[channel, 1], probe[channel, 2],
                probe[channel, 0] - probe[channel, 6]);
            terms[3 + channel] = new Vector4(probe[channel, 4], probe[channel, 5], probe[channel, 6] * 3, probe[channel, 7]);
        }
        terms[6] = new Vector4(probe[0, 8], probe[1, 8], probe[2, 8], 1);
        return terms;
    }

    private static PostRecord CapturePost(UniversalRenderPipelineAsset pipeline, Camera camera)
    {
        var post = new PostRecord();
        if (pipeline == null || pipeline.volumeProfile == null || !camera.GetUniversalAdditionalCameraData().renderPostProcessing)
        {
            return post;
        }
        VolumeProfile profile = pipeline.volumeProfile;
        if (profile.TryGet(out Tonemapping tone) && tone.active && tone.mode.overrideState)
        {
            post.tonemapping = tone.mode.value.ToString();
        }
        if (profile.TryGet(out Bloom bloom) && bloom.active && bloom.intensity.overrideState)
        {
            post.bloomIntensity = bloom.intensity.value;
            post.bloomThreshold = Mathf.GammaToLinearSpace(bloom.threshold.value);
            post.bloomScatter = Mathf.Lerp(0.05f, 0.95f, bloom.scatter.value);
            post.bloomIterations = bloom.maxIterations.value;
        }
        if (profile.TryGet(out Vignette vignette) && vignette.active && vignette.intensity.overrideState)
        {
            post.vignetteIntensity = vignette.intensity.value;
            post.vignetteSmoothness = vignette.smoothness.value;
            post.vignetteCenter = vignette.center.value;
            post.vignetteColor = vignette.color.value;
            post.vignetteRounded = vignette.rounded.value;
        }
        return post;
    }

    private static float[] GetCascadeSplits(UniversalRenderPipelineAsset pipeline)
    {
        switch (pipeline.shadowCascadeCount)
        {
            case 2: return new[] { pipeline.cascade2Split };
            case 3: return new[] { pipeline.cascade3Split.x, pipeline.cascade3Split.y };
            case 4: return new[] { pipeline.cascade4Split.x, pipeline.cascade4Split.y, pipeline.cascade4Split.z };
            default: return new float[0];
        }
    }

    private SkyRecord CaptureSky(Material material)
    {
        if (material == null || !(material.GetTexture("_Tex") is Cubemap source))
        {
            return null;
        }
        string path = AssetDatabase.GetAssetPath(source);
        var importer = (TextureImporter)AssetImporter.GetAtPath(path);
        bool restore = !importer.isReadable;
        try
        {
            if (restore)
            {
                importer.isReadable = true;
                importer.SaveAndReimport();
                source = AssetDatabase.LoadAssetAtPath<Cubemap>(path);
            }
            int mip = 0;
            while ((source.width >> mip) > 256 && mip + 1 < source.mipmapCount)
            {
                ++mip;
            }
            int inputSize = source.width >> mip;
            int outputSize = Mathf.Min(inputSize, 256);
            int step = inputSize / outputSize;
            const string file = "visual/cubemap.rgba32f";
            using (var writer = new BinaryWriter(File.Create(Destination(file))))
            {
                for (int face = 0; face < 6; ++face)
                {
                    var pixels = source.GetPixels((CubemapFace)face, mip);
                    for (int y = 0; y < outputSize; ++y)
                    {
                        for (int x = 0; x < outputSize; ++x)
                        {
                            Color average = Color.clear;
                            for (int row = 0; row < step; ++row)
                                for (int column = 0; column < step; ++column)
                                    average += pixels[(y * step + row) * inputSize + x * step + column];
                            WriteVector(writer, (Vector4)(average / (step * step)));
                        }
                    }
                }
            }
            return new SkyRecord
            {
                id = Reference(source), file = file, size = outputSize,
                tint = material.GetColor("_Tint"), exposure = material.GetFloat("_Exposure"), rotation = material.GetFloat("_Rotation"),
            };
        }
        finally
        {
            if (restore)
            {
                importer.isReadable = false;
                importer.SaveAndReimport();
            }
        }
    }

    private MinimapRecord CaptureMinimap(GameObject[] roots, Camera camera, TopDownCameraFollow follow,
        RawImage image, MinimapArrow arrow)
    {
        Canvas canvas = image.canvas.rootCanvas;
        var scaler = canvas.GetComponent<CanvasScaler>();
        var mask = image.GetComponentInParent<Mask>();
        var rect = mask != null ? (RectTransform)mask.transform : image.rectTransform;
        var relativeCenter = rect.InverseTransformPoint(image.rectTransform.TransformPoint(image.rectTransform.rect.center)) - (Vector3)rect.rect.center;
        var maskImage = mask != null ? mask.GetComponent<Image>() : null;
        var maskSprite = maskImage != null ? maskImage.sprite : null;
        var maskUv = maskSprite != null ? UnityEngine.Sprites.DataUtility.GetOuterUV(maskSprite) : new Vector4(0, 0, 1, 1);
        string maskTexture = maskSprite != null ? assets[Reference(maskSprite.texture)].originalFile : "";
        var icons = FindPlayComponents<SpriteRenderer>(roots).Where(item => item.enabled && item.sprite != null &&
            (camera.cullingMask & (1 << item.gameObject.layer)) != 0).Select(item =>
        {
            Sprite sprite = item.sprite;
            string id = Reference(sprite.texture);
            var descriptor = (AssetImporter.GetAtPath(assets[id].path) as TextureImporter);
            return new IconRecord
            {
                id = SceneId(item), layer = item.gameObject.layer, texture = assets[id].originalFile,
                srgb = descriptor == null || descriptor.sRGBTexture, color = item.color,
                vertices = sprite.vertices, uv = sprite.uv, triangles = sprite.triangles.Select(i => (int)i).ToArray(),
                localToWorld = Columns(item.localToWorldMatrix),
            };
        }).ToArray();
        return new MinimapRecord
        {
            initialPosition = camera.transform.position, rotation = camera.transform.rotation,
            offset = follow.offset, smooth = follow.smoothSpeed,
            fov = camera.fieldOfView, orthographic = camera.orthographic, size = camera.orthographicSize,
            near = camera.nearClipPlane, far = camera.farClipPlane, mask = camera.cullingMask,
            clear = camera.backgroundColor, clearFlags = (int)camera.clearFlags,
            width = camera.targetTexture.width, height = camera.targetTexture.height,
            canvasSize = scaler.referenceResolution, match = scaler.matchWidthOrHeight,
            anchor = (rect.anchorMin + rect.anchorMax) * 0.5f, position = rect.anchoredPosition,
            dimensions = rect.sizeDelta, pivot = rect.pivot, capturedRect = rect.rect.size,
            uiRotation = rect.localEulerAngles.z, contentDimensions = image.rectTransform.rect.size,
            contentCenter = relativeCenter, maskTexture = maskTexture, maskUv = maskUv,
            uvRect = image.uvRect, useMask = mask != null,
            arrowOffset = arrow.offset, arrowOrigin = arrow.transform.position, arrowRotation = arrow.transform.rotation,
            arrowOnlyYaw = arrow.syncOnlyYRotation,
            arrowIds = arrow.GetComponentsInChildren<Renderer>().Select(SceneId).ToArray(),
            icons = icons,
        };
    }

    private ClothRecord CaptureCloth(SkinnedMeshRenderer renderer, bool reference)
    {
        var cloth = renderer.GetComponent<Cloth>();
        var settings = renderer.GetComponent<SoftBody3D>();
        var simulation = cloth.vertices;
        var coefficients = cloth.coefficients;
        var sampled = new Mesh();
        var distances = new float[renderer.sharedMesh.vertexCount];
        float maxSeam = 0;
        try
        {
            if (simulation.Length != coefficients.Length || simulation.Length == 0)
            {
                throw new InvalidOperationException($"Cloth coefficient mapping unavailable: {simulation.Length}/{coefficients.Length}.");
            }
            renderer.BakeMesh(sampled, false);
            var unscaledPose = sampled.vertices;
            renderer.BakeMesh(sampled, true);
            var bindPose = renderer.sharedMesh.vertices;
            Vector3[] boneRelative = null;
            if (renderer.rootBone != null)
            {
                var root = renderer.rootBone;
                // BakeMesh without scale compensation already contains renderer scale.
                Quaternion inverse = Quaternion.Inverse(root.rotation);
                Quaternion rotation = inverse * renderer.transform.rotation;
                Vector3 offset = inverse * (renderer.transform.position - root.position);
                boneRelative = unscaledPose.Select(position => rotation * position + offset).ToArray();
            }
            if (reference)
            {
                WriteJson("reference/cloth-geometry.json", new ClothGeometryRecord
                {
                    simulation = simulation, unscaledPose = unscaledPose,
                    scaledPose = sampled.vertices, bindPose = bindPose, boneRelative = boneRelative,
                });
            }
            float bestFit = float.PositiveInfinity;
            foreach (var vertices in new[] { boneRelative, bindPose, unscaledPose, sampled.vertices }.Where(value => value != null))
            {
                float summedError = 0, maxError = 0;
                var mapping = new int[vertices.Length];
                for (int index = 0; index < vertices.Length; ++index)
                {
                    int nearest = 0;
                    float error = float.PositiveInfinity;
                    for (int candidate = 0; candidate < simulation.Length; ++candidate)
                    {
                        float cost = (simulation[candidate] - vertices[index]).sqrMagnitude;
                        if (cost < error)
                        {
                            nearest = candidate;
                            error = cost;
                        }
                    }
                    summedError += error;
                    maxError = Mathf.Max(maxError, error);
                    mapping[index] = nearest;
                }
                if (summedError < bestFit)
                {
                    bestFit = summedError;
                    maxSeam = Mathf.Sqrt(maxError);
                    for (int index = 0; index < mapping.Length; ++index)
                    {
                        distances[index] = settings.useHybridSoftness
                            ? Mathf.Min(settings.softness, coefficients[mapping[index]].maxDistance) : settings.softness;
                    }
                }
            }
        }
        finally
        {
            Object.DestroyImmediate(sampled);
        }
        return new ClothRecord
        {
            distances = distances, sourceCount = coefficients.Length, maximumVertexDifference = maxSeam,
            damping = settings.damping, stretching = settings.stretchingStiffness, bending = settings.bendingStiffness,
            velocityScale = settings.worldVelocityScale, accelerationScale = settings.worldAccelerationScale,
            rebuildFrames = 2,
        };
    }

    private static ComparisonRecord[] MakeComparisonCases(GameObject[] roots, MainCamera_Action follow,
        DataManager data, AnimationClip idle, AnimationClip jump)
    {
        var transform = follow.target;
        var floor = GameSampleExporter.FindFloor(roots, transform.position);
        var ray = new Ray(transform.position, Vector3.down);
        Collider collider = floor.GetComponents<Collider>().First(item => item.enabled && !item.isTrigger);
        if (!collider.Raycast(ray, out RaycastHit hit, 100))
        {
            throw new InvalidOperationException("Cannot locate the start floor for visual comparisons.");
        }
        CharacterController player = transform.GetComponent<CharacterController>();
        Vector3 idlePosition = hit.point + Vector3.up * (player.bounds.extents.y + player.skinWidth * transform.lossyScale.y);
        float startScale = transform.localScale.x, size = follow.GetComponent<Camera>().orthographicSize;
        return new[]
        {
            new ComparisonRecord { name = "idle", position = idlePosition, meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "jump", position = idlePosition + Vector3.up * 1.6f,
                meshScale = startScale, size = size, clip = jump.name, time = 0.25f },
            new ComparisonRecord { name = "growth", position = idlePosition + Vector3.up * 3.0f,
                meshScale = data.scalePerLevel[1], size = size + data.scaleChangedPlusSize, clip = idle.name },
            new ComparisonRecord { name = "chocolate", position = new Vector3(22, -8, -49),
                meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "water", position = idlePosition,
                meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "lens", position = idlePosition,
                meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "perspective", position = idlePosition,
                meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "map-turn", position = idlePosition,
                meshScale = startScale, size = size, clip = idle.name },
            new ComparisonRecord { name = "start", position = idlePosition,
                meshScale = startScale, size = size, clip = idle.name },
        };
    }

    private void WriteUnityReferences(Camera camera, Camera minimap, TopDownCameraFollow mapFollow, MinimapArrow arrow,
        Animator animator, MainCamera_Action follow, ComparisonRecord[] cases, AnimationClip idle, AnimationClip jump,
        GameObject water, SkinnedMeshRenderer player, Color initialColor, float lightness)
    {
        var target = follow.target;
        // The editor Cloth keeps its previous simulation mesh. Render a fresh skinned pose
        // from a disposable copy of the same rig; gameplay also disables Cloth during scaling.
        var rig = Object.Instantiate(target.gameObject, target.parent);
        string animatorPath = AnimationUtility.CalculateTransformPath(animator.transform, target);
        string skinPath = AnimationUtility.CalculateTransformPath(player.transform, target);
        var rigAnimator = (string.IsNullOrEmpty(animatorPath) ? rig.transform : rig.transform.Find(animatorPath))
            .GetComponent<Animator>();
        var rigSkin = (string.IsNullOrEmpty(skinPath) ? rig.transform : rig.transform.Find(skinPath))
            .GetComponent<SkinnedMeshRenderer>();
        foreach (var renderer in rig.GetComponentsInChildren<Renderer>())
        {
            renderer.enabled = false;
        }
        foreach (var cloth in rig.GetComponentsInChildren<Cloth>())
        {
            Object.DestroyImmediate(cloth);
        }
        var drawable = new GameObject("Stage 4 pose comparison");
        drawable.layer = player.gameObject.layer;
        drawable.transform.SetParent(rigSkin.transform, false);
        var poseFilter = drawable.AddComponent<MeshFilter>();
        var poseRenderer = drawable.AddComponent<MeshRenderer>();
        poseRenderer.shadowCastingMode = player.shadowCastingMode;
        poseRenderer.receiveShadows = player.receiveShadows;
        var pose = new Mesh();
        bool originalPlayerEnabled = player.enabled;
        player.enabled = false;
        Quaternion startRotation = target.rotation;
        Vector3 offset = Quaternion.Euler(follow.pitch, follow.yaw, 0) * follow.offset;
        var cameraData = camera.GetUniversalAdditionalCameraData();
        bool originalPostProcessing = cameraData.renderPostProcessing;
        var originalDepth = cameraData.requiresDepthOption;
        var lensObject = new GameObject("Stage 4 lens comparison");
        var volume = lensObject.AddComponent<Volume>();
        var profile = ScriptableObject.CreateInstance<VolumeProfile>();
        volume.isGlobal = true;
        volume.priority = 100;
        volume.sharedProfile = profile;
        var trialLens = profile.Add<LensDistortion>(true);
        trialLens.intensity.value = -0.45f;
        volume.enabled = false;
        Material authored = player.sharedMaterial;
        var liveMaterial = new Material(authored);
        liveMaterial.SetColor("_BaseColor_01", initialColor);
        liveMaterial.SetColor("_BaseColor_02", Color.Lerp(initialColor, Color.white, lightness));
        liveMaterial.SetColor("_FresnelColor", initialColor);
        try
        {
            foreach (var sample in cases)
            {
                water.SetActive(sample.name == "water");
                poseRenderer.sharedMaterial = sample.name == "start" ? liveMaterial : authored;
                cameraData.requiresDepthOption = water.activeSelf ? CameraOverrideOption.On : originalDepth;
                volume.enabled = sample.name == "lens";
                cameraData.renderPostProcessing = originalPostProcessing || volume.enabled;
                rig.transform.position = sample.position;
                rig.transform.rotation = sample.name == "map-turn" ? Quaternion.Euler(0, 90, 0) * startRotation : startRotation;
                rig.transform.localScale = Vector3.one * sample.meshScale;
                AnimationClip clip = sample.clip == jump.name ? jump : idle;
                clip.SampleAnimation(rigAnimator.gameObject, sample.time);
                rigSkin.BakeMesh(pose, useScale: true);
                poseFilter.sharedMesh = pose;
                camera.transform.position = sample.position + offset;
                camera.orthographic = sample.name != "perspective";
                camera.orthographicSize = sample.size;
                minimap.transform.position = sample.position + mapFollow.offset;
                arrow.transform.position = sample.position + arrow.offset;
                if (arrow.syncOnlyYRotation)
                {
                    Vector3 angle = arrow.transform.eulerAngles;
                    arrow.transform.rotation = Quaternion.Euler(angle.x, rig.transform.eulerAngles.y, angle.z);
                }
                else
                {
                    arrow.transform.rotation = rig.transform.rotation;
                }
                RenderReference(camera, 1280, 720, $"reference/unity-{sample.name}.png", warm: true);
                if (sample.name == "water")
                {
                    var waterRenderer = water.GetComponent<MeshRenderer>();
                    Material material = waterRenderer.sharedMaterial;
                    Debug.Log($"Stage 4 water fixture: {material.shader.name}, supported={material.shader.isSupported}, " +
                        $"queue={material.renderQueue}, passes={string.Join(",", Enumerable.Range(0, material.passCount).Select(material.GetPassName))}, " +
                        $"screen position={camera.WorldToScreenPoint(waterRenderer.bounds.center)}, scene={water.scene.path}");
                }
                if (sample.name == "idle" || sample.name == "map-turn")
                {
                    string suffix = sample.name == "idle" ? "" : "-turn";
                    RenderReference(minimap, minimap.targetTexture.width, minimap.targetTexture.height,
                        $"reference/unity-minimap{suffix}.png");
                }
                if (sample.name == "idle")
                {
                    RenderSkyReference(camera, 1280, 720, "reference/unity-sky.png");
                    RenderSkyReference(minimap, minimap.targetTexture.width, minimap.targetTexture.height,
                        "reference/unity-minimap-sky.png");
                }
            }
        }
        finally
        {
            cameraData.renderPostProcessing = originalPostProcessing;
            cameraData.requiresDepthOption = originalDepth;
            player.enabled = originalPlayerEnabled;
            Object.DestroyImmediate(rig);
            Object.DestroyImmediate(pose);
            Object.DestroyImmediate(liveMaterial);
            Object.DestroyImmediate(lensObject);
            Object.DestroyImmediate(trialLens);
            Object.DestroyImmediate(profile);
        }
    }

    private void RenderSkyReference(Camera camera, int width, int height, string path)
    {
        var mask = camera.cullingMask;
        try
        {
            camera.cullingMask = 0;
            RenderReference(camera, width, height, path, warm: true);
        }
        finally
        {
            camera.cullingMask = mask;
        }
    }

    private void RenderReference(Camera camera, int width, int height, string path, bool warm = false)
    {
        // An LDR target clips HDR graph output before the camera's Neutral pass.
        var render = RenderTexture.GetTemporary(width, height, 24, RenderTextureFormat.ARGBHalf, RenderTextureReadWrite.Linear);
        var before = RenderTexture.active;
        var target = camera.targetTexture;
        var readback = new Texture2D(width, height, TextureFormat.RGBAHalf, false, true);
        var rgb = new Texture2D(width, height, TextureFormat.RGB24, false);
        try
        {
            var request = new RenderPipeline.StandardRequest { destination = render };
            if (RenderPipeline.SupportsRenderRequest(camera, request))
            {
                if (warm)
                {
                    RenderPipeline.SubmitRenderRequest(camera, request);
                }
                RenderPipeline.SubmitRenderRequest(camera, request);
            }
            else
            {
                camera.targetTexture = render;
                camera.Render();
            }
            RenderTexture.active = render;
            readback.ReadPixels(new Rect(0, 0, width, height), 0, 0);
            var pixels = readback.GetPixels().Select(color => (Color32)new Color(
                Mathf.LinearToGammaSpace(color.r), Mathf.LinearToGammaSpace(color.g), Mathf.LinearToGammaSpace(color.b), 1)).ToArray();
            rgb.SetPixels32(pixels);
            rgb.Apply();
            File.WriteAllBytes(Destination(path), rgb.EncodeToPNG());
        }
        finally
        {
            RenderTexture.active = before;
            camera.targetTexture = target;
            RenderTexture.ReleaseTemporary(render);
            Object.DestroyImmediate(readback);
            Object.DestroyImmediate(rgb);
        }
    }

    [Serializable] private sealed class VisualRecord
    {
        public string unityVersion;
        public int cameraMask, clearFlags, shadowResolution;
        public float lightIntensity, shadowStrength, shadowBias, shadowNormalBias, shadowDistance, perspectiveFov;
        public float[] shadowSplits;
        public float reflectionIntensity, playerLightness;
        public bool softShadows, orthographic;
        public Color clearColor, lightColor, ambientSky, ambientGround;
        public Vector3 lightDirection;
        public Vector4[] ambientProbe;
        public SkyRecord sky;
        public LensRecord lens;
        public PostRecord post;
        public MinimapRecord minimap;
        public ClothRecord cloth;
        public PoseRecord idle, walk, jump;
        public TransitionRecord[] playerTransitions;
        public DrawRecord waterProbe;
        public ComparisonRecord[] cases;
    }
    [Serializable] private sealed class TransitionRecord
    {
        public float blendSeconds, exitSeconds;
        public bool looping;
    }
    [Serializable] private sealed class PostRecord
    {
        public string tonemapping = "None";
        public int bloomIterations;
        public float bloomIntensity, bloomThreshold, bloomScatter, vignetteIntensity, vignetteSmoothness;
        public bool vignetteRounded;
        public Vector2 vignetteCenter = new Vector2(0.5f, 0.5f);
        public Color vignetteColor = Color.black;
    }
    [Serializable] private sealed class SkyRecord
    {
        public string id, file;
        public int size;
        public Color tint;
        public float exposure, rotation;
    }
    [Serializable] private sealed class LensRecord
    {
        public bool enabled;
        public float intensity, scale = 1;
        public Vector2 axis = Vector2.one, center = new Vector2(0.5f, 0.5f);
    }
    [Serializable] private sealed class MinimapRecord
    {
        public Vector3 initialPosition, offset, arrowOffset, arrowOrigin;
        public Quaternion rotation, arrowRotation;
        public bool orthographic, useMask, arrowOnlyYaw;
        public float fov, near, far, smooth, size, match, uiRotation;
        public int mask, width, height, clearFlags;
        public Color clear;
        public Vector2 canvasSize, anchor, position, dimensions, capturedRect, pivot, contentDimensions, contentCenter;
        public Rect uvRect;
        public string maskTexture;
        public Vector4 maskUv;
        public string[] arrowIds;
        public IconRecord[] icons;
    }
    [Serializable] private sealed class IconRecord
    {
        public string id, texture;
        public int layer;
        public bool srgb;
        public Color color;
        public Vector2[] vertices, uv;
        public Vector4[] localToWorld;
        public int[] triangles;
    }
    [Serializable] private sealed class ClothRecord
    {
        public float[] distances;
        public int sourceCount, rebuildFrames;
        public float maximumVertexDifference, damping, stretching, bending, velocityScale, accelerationScale;
    }
    [Serializable] private sealed class ClothGeometryRecord
    {
        public Vector3[] simulation, unscaledPose, scaledPose, bindPose, boneRelative;
    }
    [Serializable] private sealed class ComparisonRecord
    {
        public string name, clip;
        public Vector3 position;
        public float size, meshScale, time;
    }
}
