using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using TMPro;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private const string PlayScenePath = "Assets/Scenes/Game.unity";

    public static void ExportPlayBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-jelly-stage2-root");
        if (index < 0 || index + 1 == args.Length)
        {
            throw new ArgumentException("Specify -jelly-stage2-root followed by the output directory.");
        }
        new StageOneExporter(args[index + 1]).ExportPlay(false);
    }

    private void ExportPlay(bool wholeMap, bool visuals = false, bool references = false)
    {
        Scene scene = EditorSceneManager.OpenScene(PlayScenePath, OpenSceneMode.Single);
        GameObject[] roots = scene.GetRootGameObjects();
        Camera camera = FindPlayComponents<Camera>(roots).Single(item => item.CompareTag("MainCamera"));
        int layers = camera.cullingMask;
        if (visuals)
        {
            layers |= FindPlayComponents<TopDownCameraFollow>(roots).Single().GetComponent<Camera>().cullingMask;
        }
        MainCamera_Action follow = camera.GetComponent<MainCamera_Action>();
        Transform player = follow.target;
        var controller = player.GetComponent<CharacterController>();
        var playerLogic = player.GetComponent<PlayerController>();
        var playerRenderer = player.GetComponentInChildren<SkinnedMeshRenderer>();
        var meshTrigger = player.GetComponentsInChildren<MeshCollider>().Single(item => item.CompareTag("PlayerMesh"));
        var timer = FindPlayComponents<GameTimer>(roots).Single();
        var judge = FindPlayComponents<ClearJudge>(roots).Single();
        var data = FindPlayComponents<DataManager>(roots).Single();
        Physics.SyncTransforms();
        var region = new Bounds(new Vector3(-66, -17, 3), new Vector3(152, 72, 252));
        var jellies = FindPlayComponents<JellyColliderAbsorb>(roots).Where(jelly =>
            jelly.enabled && (wholeMap || region.Contains(jelly.transform.position)))
            .Select(jelly => CapturePlayJelly(jelly, wholeMap)).ToArray();
        var colliders = FindPlayComponents<Collider>(roots).Where(item => item.enabled &&
            !item.isTrigger && item != controller && item.transform != player &&
            !item.transform.IsChildOf(player) && item.GetComponentInParent<JellyColliderAbsorb>() == null &&
            (wholeMap || item.bounds.Intersects(region))).Select(item =>
        {
            PlayCollider value = CapturePlayCollider(item);
            value.scale = item.transform == judge.scaleTransform || item.transform.IsChildOf(judge.scaleTransform);
            return value;
        }).ToArray();
        IEnumerable<Renderer> worldRenderers = wholeMap
            ? FindPlayComponents<Renderer>(roots) : FindPlayComponents<MeshRenderer>(roots);
        var draws = worldRenderers.Where(item => item.enabled &&
            (wholeMap || item.bounds.Intersects(region)) && (layers & (1 << item.gameObject.layer)) != 0 &&
            item.GetComponentInParent<JellyColliderAbsorb>() == null && !item.transform.IsChildOf(player) &&
            ((item is SkinnedMeshRenderer skin && skin.sharedMesh != null) ||
                (item is MeshRenderer && item.TryGetComponent<MeshFilter>(out var filter) && filter.sharedMesh != null)))
            .Select(item =>
        {
            var skin = item as SkinnedMeshRenderer;
            Mesh mesh = skin != null ? skin.sharedMesh : item.GetComponent<MeshFilter>().sharedMesh;
            var draw = CaptureDraw(item, mesh, skin == null ? PlayMeshFile(mesh, SceneId(item.GetComponent<MeshFilter>())) :
                WritePose("play/world-" + SceneId(item) + ".jgm", skin), "world");
            bool movesWithScale = item.transform == judge.scaleTransform || item.transform.IsChildOf(judge.scaleTransform);
            var body = item.GetComponentInParent<Rigidbody>();
            return new WorldDraw
            {
                draw = draw,
                scale = movesWithScale,
                layer = item.gameObject.layer,
                bodyId = body != null && body.CompareTag("Sphere") ? SceneId(body) : "",
            };
        }).ToArray();
        Vector3 cameraOffset = Quaternion.Euler(follow.pitch, follow.yaw, 0) * follow.offset;
        var record = new PlayRecord
        {
            path = scene.path,
            wholeMap = wholeMap,
            world = draws,
            colliders = colliders,
            jellies = jellies,
            player = CaptureDraw(playerRenderer, playerRenderer.sharedMesh, WritePose("play/player.jgm", playerRenderer), "player"),
            playerCollider = CapturePlayCollider(controller),
            playerMesh = CapturePlayCollider(meshTrigger),
            spawn = player.position,
            playerRotation = player.rotation,
            playerScale = player.lossyScale.x,
            moveSpeed = playerLogic.moveSpeed,
            rotateSpeed = playerLogic.rotateSpeed,
            playerGravity = playerLogic.gravity,
            terminalSpeed = playerLogic.terminalVelocity,
            jump = playerLogic.originalJumpForce,
            pushPower = player.GetComponent<PushObject>()?.pushPower ?? 2,
            gravity = Physics.gravity,
            fixedSeconds = Time.fixedDeltaTime,
            maximumSeconds = Time.maximumDeltaTime,
            cameraRotation = camera.transform.rotation,
            cameraOffset = cameraOffset,
            cameraSize = camera.orthographicSize,
            cameraNear = camera.nearClipPlane,
            cameraFar = camera.farClipPlane,
            cameraSmooth = follow.smoothTime,
            baseSize = follow.baseOrthographicSize,
            scaleTrigger = CapturePlayCollider(judge.GetComponent<Collider>()),
            scaleTop = judge.scaleTransform.position,
            scaleDepth = judge.sinkDistance,
            scaleSpeed = judge.moveSpeed,
            scales = data.scalePerLevel.Take(data.maxScaleLevel).ToArray(),
            effects = data.jellyEffects.Select(effect => new PlayEffect { type = (int)effect.type, rgb = effect.rgbChange }).ToArray(),
            colorRules = data.rangeRules.Select(rule => new PlayColorRule
            {
                type = (int)rule.resultType,
                color = rule.color,
                minPrimary = rule.minPrimary,
                primaryDifference = rule.primaryMinDifference,
                minComposite = rule.minComposite,
            }).ToArray(),
            initialView = data.initialViewColor,
            initialJudged = data.initialSystemColor,
            maxImpurity = data.maxImpurity,
            maxDifference = data.maxDifference,
            darkness = data.darknessStep,
            growthCount = data.scaleLevelUpExp,
            // The reference executable adds 100 in AbsorbColor.
            scorePerJelly = 100,
            targetScore = data.targetScore,
            jumpBonus = data.IncreaseJumpForceValue,
            growthSeconds = data.scaleIncreaseTime,
            shrinkSeconds = data.scaleDecreaseTime,
            cameraGrowSeconds = data.scaleIncreaseDuration,
            cameraShrinkSeconds = data.scaleDecreaseDuration,
            cameraStep = data.scaleChangedPlusSize,
            limitSeconds = timer.limitTime,
            starSeconds = data.targetTime,
            map = wholeMap ? CaptureWholeMap(scene, roots, data, jellies) : null,
            failure = CaptureFailure(playerLogic.jellyAnimator),
            font = CapturePlayFont(timer.timerText),
            visual = visuals ? CaptureVisuals(roots, camera, follow, playerLogic, playerRenderer, data, references) : null,
        };
        WriteJson("play.json", record);
        if (wholeMap)
        {
            WriteJson("map-assets.json", new Catalog
            {
                assets = assets.Values.OrderBy(asset => asset.id, StringComparer.Ordinal).ToArray(),
                unresolved = unresolved.ToArray(),
            });
        }
        Debug.Log($"Stage {(visuals ? 4 : wholeMap ? 3 : 2)} play export: {draws.Length} draws, {colliders.Length} colliders, " +
            $"{jellies.Length} authored jellies; fail event {record.failure.eventSeconds}s.");
    }

    private static IEnumerable<T> FindPlayComponents<T>(IEnumerable<GameObject> roots) where T : Component =>
        roots.SelectMany(root => root.GetComponentsInChildren<T>(false));

    private string PlayMeshFile(Mesh mesh, string ownerId)
    {
        if (EditorUtility.IsPersistent(mesh))
        {
            return assets[Reference(mesh)].dataFile;
        }
        return assets[CaptureGeneratedMesh(mesh, ownerId, "m_Mesh")].dataFile;
    }

    private PlayJelly CapturePlayJelly(JellyColliderAbsorb behavior, bool navigation, string stableId = "")
    {
        Renderer renderer = behavior.GetComponentInChildren<Renderer>();
        Collider[] shapes = behavior.GetComponentsInChildren<Collider>().Where(item => item.enabled).ToArray();
        var skin = renderer as SkinnedMeshRenderer;
        Mesh mesh = skin != null ? skin.sharedMesh : renderer.GetComponent<MeshFilter>().sharedMesh;
        Rigidbody body = behavior.GetComponent<Rigidbody>();
        string id = string.IsNullOrEmpty(stableId) ? SceneId(behavior) : stableId;
        var draw = CaptureDraw(renderer, mesh, skin != null
            ? WritePose("play/jelly-" + id.Replace(':', '_') + ".jgm", skin)
            : PlayMeshFile(mesh, SceneId(renderer.GetComponent<MeshFilter>())), "jelly");
        if (!string.IsNullOrEmpty(stableId))
        {
            draw.id = stableId;
        }
        return new PlayJelly
        {
            id = id,
            type = (int)behavior.GetComponent<JellyObject>().jellyType,
            position = behavior.transform.position,
            speed = behavior.absorbSpeed,
            duration = 0.6f,
            mass = body.mass,
            hasAi = behavior.GetComponentInChildren<UnityEngine.AI.NavMeshAgent>() != null,
            layer = renderer.gameObject.layer,
            rotation = behavior.transform.rotation,
            agent = navigation ? CaptureAgent(behavior, skin) : null,
            draw = draw,
            colliders = shapes.Select(CapturePlayCollider).ToArray(),
        };
    }

    private PlayCollider CapturePlayCollider(Collider collider)
    {
        Rigidbody body = collider.attachedRigidbody;
        var value = new PlayCollider
        {
            id = SceneId(collider), name = collider.name, type = collider.GetType().Name,
            localToWorld = Columns(collider.transform.localToWorldMatrix),
            rotation = collider.transform.rotation,
            worldScale = collider.transform.lossyScale,
            boundsCenter = collider.bounds.center, boundsSize = collider.bounds.size,
            layer = collider.gameObject.layer,
            bodyId = body != null && collider.CompareTag("Sphere") ? SceneId(body) : "",
            mass = body != null ? body.mass : 0,
        };
        switch (collider)
        {
            case BoxCollider box: value.center = box.center; value.size = box.size; break;
            case SphereCollider sphere: value.center = sphere.center; value.radius = sphere.radius; break;
            case CapsuleCollider capsule:
                value.center = capsule.center; value.radius = capsule.radius; value.height = capsule.height;
                value.axis = capsule.direction; break;
            case CharacterController character:
                value.center = character.center; value.radius = character.radius; value.height = character.height;
                value.axis = 1; value.slope = character.slopeLimit; value.step = character.stepOffset;
                value.skin = character.skinWidth; value.minimumMove = character.minMoveDistance; break;
            case MeshCollider mesh:
                value.meshFile = PlayMeshFile(mesh.sharedMesh, value.id); value.convex = mesh.convex; break;
        }
        return value;
    }

    private FailureRecord CaptureFailure(Animator animator)
    {
        const string callback = "OnFailAnimationFinished";
        AnimationClip clip = animator.runtimeAnimatorController.animationClips.Distinct()
            .Single(item => AnimationUtility.GetAnimationEvents(item).Any(evt => evt.functionName == callback));
        AnimationEvent finish = AnimationUtility.GetAnimationEvents(clip).Single(evt => evt.functionName == callback);
        GameObject clone = Object.Instantiate(animator.gameObject);
        try
        {
            foreach (Cloth cloth in clone.GetComponentsInChildren<Cloth>())
            {
                Object.DestroyImmediate(cloth);
            }
            var renderer = clone.GetComponentInChildren<SkinnedMeshRenderer>();
            const int samplesPerSecond = 20;
            int count = Mathf.CeilToInt(finish.time * samplesPerSecond) + 1;
            var frames = new string[count];
            for (int i = 0; i < frames.Length; ++i)
            {
                clip.SampleAnimation(clone, Mathf.Min(finish.time, (float)i / samplesPerSecond));
                frames[i] = WritePose($"play/failure-{i:00}.jgm", renderer);
            }
            return new FailureRecord
            {
                clipId = Reference(clip),
                clipPath = AssetDatabase.GetAssetPath(clip),
                callback = callback,
                eventSeconds = finish.time,
                samplesPerSecond = samplesPerSecond,
                frames = frames,
            };
        }
        finally
        {
            Object.DestroyImmediate(clone);
        }
    }

    private PlayFont CapturePlayFont(TMP_Text timer)
    {
        TMP_FontAsset font = timer.font;
        Texture2D atlas = font.atlasTextures[0];
        const string file = "play/atlas.png";
        WriteAtlas(file, atlas);
        return new PlayFont
        {
            atlas = file,
            fontId = Reference(font),
            atlasId = Reference(atlas),
            glyphs = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:.-+/!?".Select(character =>
            {
                if (!font.characterLookupTable.TryGetValue(character, out TMP_Character item) ||
                    item.glyph.atlasIndex != 0)
                {
                    return null;
                }
                var rect = item.glyph.glyphRect;
                var metrics = item.glyph.metrics;
                return new PlayGlyph
                {
                    text = character.ToString(),
                    uvMin = new Vector2((float)rect.x / atlas.width, (float)rect.y / atlas.height),
                    uvMax = new Vector2((float)(rect.x + rect.width) / atlas.width, (float)(rect.y + rect.height) / atlas.height),
                    bearing = new Vector2(metrics.horizontalBearingX, metrics.horizontalBearingY),
                    size = new Vector2(metrics.width, metrics.height),
                    advance = metrics.horizontalAdvance,
                };
            }).Where(item => item != null).ToArray(),
        };
    }

    [Serializable] private sealed class PlayRecord
    {
        public string path;
        public bool wholeMap;
        public MapRecord map;
        public VisualRecord visual;
        public WorldDraw[] world;
        public PlayCollider[] colliders;
        public PlayJelly[] jellies;
        public DrawRecord player;
        public PlayCollider playerCollider, playerMesh, scaleTrigger;
        public PlayFont font;
        public FailureRecord failure;
        public Vector3 spawn, gravity, cameraOffset, scaleTop;
        public Quaternion playerRotation, cameraRotation;
        public float moveSpeed, rotateSpeed, playerGravity, terminalSpeed, jump, jumpBonus, pushPower, playerScale;
        public float fixedSeconds, maximumSeconds, cameraSize, baseSize, cameraNear, cameraFar, cameraSmooth;
        public float cameraGrowSeconds, cameraShrinkSeconds, cameraStep, scaleDepth, scaleSpeed;
        public float limitSeconds, starSeconds, growthSeconds, shrinkSeconds;
        public int maxImpurity, maxDifference, darkness, growthCount, scorePerJelly, targetScore;
        public Color32 initialView, initialJudged;
        public float[] scales;
        public PlayEffect[] effects;
        public PlayColorRule[] colorRules;
    }

    [Serializable] private sealed class PlayEffect { public int type; public Vector3Int rgb; }
    [Serializable] private sealed class PlayColorRule
    {
        public int type, minPrimary, primaryDifference, minComposite;
        public Color color;
    }
    [Serializable] private sealed class WorldDraw { public DrawRecord draw; public bool scale; public string bodyId; public int layer; }
    [Serializable] private sealed class PlayJelly
    {
        public string id;
        public int type;
        public Vector3 position;
        public float speed, duration, mass;
        public bool hasAi;
        public int layer;
        public Quaternion rotation;
        public AgentRecord agent;
        public DrawRecord draw;
        public PlayCollider[] colliders;
    }
    [Serializable] private sealed class PlayCollider
    {
        public string id, name, type, bodyId = "", meshFile = "";
        public Vector4[] localToWorld;
        public Quaternion rotation;
        public Vector3 center, size, worldScale, boundsCenter, boundsSize;
        public float radius, height, slope, step, skin, minimumMove, mass;
        public int axis, layer;
        public bool convex, scale;
    }
    [Serializable] private sealed class FailureRecord
    {
        public string clipId, clipPath, callback;
        public float eventSeconds;
        public int samplesPerSecond;
        public string[] frames;
    }
    [Serializable] private sealed class PlayFont { public string atlas, fontId, atlasId; public PlayGlyph[] glyphs; }
    [Serializable] private sealed class PlayGlyph
    {
        public string text;
        public Vector2 uvMin, uvMax, bearing, size;
        public float advance;
    }
}
