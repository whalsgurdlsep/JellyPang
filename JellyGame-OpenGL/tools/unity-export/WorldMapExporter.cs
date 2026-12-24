using System;
using System.Collections.Generic;
using System.Linq;
using Unity.AI.Navigation;
using UnityEditor;
using UnityEngine;
using UnityEngine.AI;
using UnityEngine.SceneManagement;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private readonly Dictionary<string, PoseRecord> motionPoses = new Dictionary<string, PoseRecord>();

    public static void ExportMapBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-jelly-stage3-root");
        if (index < 0 || index + 1 == args.Length)
        {
            throw new ArgumentException("Specify -jelly-stage3-root followed by the output directory.");
        }
        new StageOneExporter(args[index + 1]).ExportPlay(true);
    }

    private MapRecord CaptureWholeMap(Scene scene, GameObject[] roots, DataManager data, PlayJelly[] jellies)
    {
        Transform[] transforms = roots.SelectMany(root => root.GetComponentsInChildren<Transform>(true)).ToArray();
        var settings = NavMesh.GetSettingsByID(0);
        var navigation = CaptureNavigation(scene, transforms);
        var milk = FindPlayComponents<Milk>(roots).Where(item => item.enabled).Select(item =>
        {
            var collider = item.GetComponent<Collider>();
            var time = new SerializedObject(item);
            using (time)
            {
                return new MilkRecord
                {
                    collider = CapturePlayCollider(collider),
                    respawnSeconds = time.FindProperty("respawnTime").floatValue,
                    hiddenRenderers = item.GetComponentsInChildren<Renderer>()
                        .Where(renderer => renderer.transform != item.transform).Select(SceneId).ToArray(),
                };
            }
        }).ToArray();
        var chocolate = FindPlayComponents<ChocolateFluid>(roots).Where(item => item.enabled).SelectMany(item =>
            item.GetComponents<Collider>().Where(collider => collider.enabled && collider.isTrigger)
                .Select(collider => new FluidRecord
                {
                    collider = CapturePlayCollider(collider),
                    surfaceY = item.transform.position.y,
                    buoyancy = item.buoyancyForce,
                    viscosity = item.chocolateViscosity,
                    interval = item.changeDirectionInterval,
                    flow = item.flowForce,
                    waveSpeed = item.waveSpeed,
                    waveForce = item.waveForce,
                })).ToArray();
        var pudding = FindPlayComponents<PuddingWiggle>(roots).Where(item => item.enabled).Select(item =>
        {
            Animator animator = item.puddingAnimator;
            SkinnedMeshRenderer renderer = animator.GetComponentInChildren<SkinnedMeshRenderer>();
            AnimationClip clip = animator.runtimeAnimatorController.animationClips.Single(entry =>
                entry.name.IndexOf("wiggl", StringComparison.OrdinalIgnoreCase) >= 0);
            return new PuddingRecord
            {
                collider = CapturePlayCollider(item.GetComponent<Collider>()),
                rendererId = SceneId(renderer),
                motion = CaptureMotion(animator, renderer, clip),
            };
        }).ToArray();
        PlaySFXAudio sfx = FindPlayComponents<PlaySFXAudio>(roots).Single();
        var templates = new List<PlayJelly>();
        var templateIndices = new Dictionary<GameObject, int>();
        var machines = FindPlayComponents<OverlapTriggerUI>(roots).Where(item => item.enabled).Select(item =>
        {
            Rotator rotor = item.rotator;
            return new MachineRecord
            {
                id = SceneId(item),
                position = item.jellySpawnTransform.position,
                pivot = rotor.transform.position,
                rotation = rotor.transform.rotation,
                rendererIds = rotor.GetComponentsInChildren<Renderer>().Select(SceneId).ToArray(),
                clipId = Reference(sfx.machineAudio),
                clipSeconds = sfx.machineAudio.length,
                pitch = sfx.machineSpeed,
                cooldown = data.spawnCoolTime,
                rotationKeys = rotor.rotationCurve.keys.Select(key => new RotationKey
                {
                    time = key.time, value = key.value, inTangent = key.inTangent, outTangent = key.outTangent,
                }).ToArray(),
                choices = item.spawnJellies.Select(choice =>
                {
                    if (!templateIndices.TryGetValue(choice.jellyPrefab, out int index))
                    {
                        index = templates.Count;
                        templateIndices.Add(choice.jellyPrefab, index);
                        string id = Reference(choice.jellyPrefab);
                        GameObject clone = Object.Instantiate(choice.jellyPrefab, Vector3.zero, Quaternion.identity);
                        try
                        {
                            Physics.SyncTransforms();
                            templates.Add(CapturePlayJelly(clone.GetComponentInChildren<JellyColliderAbsorb>(), true, id));
                        }
                        finally
                        {
                            Object.DestroyImmediate(clone);
                        }
                    }
                    return new WeightedPrefab { index = index, weight = choice.spawnWeight };
                }).ToArray(),
            };
        }).ToArray();
        var segments = jellies.Where(jelly => jelly.agent?.kind == "patrol").SelectMany(jelly =>
            jelly.agent.waypoints.Zip(jelly.agent.waypoints.Skip(1), (from, to) =>
                CapturePatrolSegment(jelly.agent, from, to))).GroupBy(segment => (segment.from, segment.to))
            .Select(group => group.First()).ToArray();
        var map = new MapRecord
        {
            navigation = navigation,
            areaCosts = Enumerable.Range(0, 32).Select(NavMesh.GetAreaCost).ToArray(),
            radius = settings.agentRadius,
            height = settings.agentHeight,
            climb = settings.agentClimb,
            slope = settings.agentSlope,
            links = FindPlayComponents<NavMeshLink>(roots).Where(item => item.enabled).Select(item => new MapLink
            {
                id = SceneId(item),
                start = item.startTransform != null ? item.startTransform.position : item.transform.TransformPoint(item.startPoint),
                end = item.endTransform != null ? item.endTransform.position : item.transform.TransformPoint(item.endPoint),
                area = item.area,
                agentType = item.agentTypeID,
                bothWays = item.bidirectional,
            }).ToArray(),
            obstacles = FindPlayComponents<NavMeshObstacle>(roots).Where(item => item.enabled).Select(item => new MapObstacle
            {
                id = SceneId(item), position = item.transform.TransformPoint(item.center),
                shape = item.shape.ToString(), size = item.size, radius = item.radius, height = item.height, carving = item.carving,
            }).ToArray(),
            patrolSegments = segments,
            floorSamples = CaptureMapFloors(roots),
            milk = milk, chocolate = chocolate, pudding = pudding, machines = machines, templates = templates.ToArray(),
        };
        Debug.Log($"Stage 3 export: {navigation.indices.Length / 3} navigation triangles, {segments.Length} patrol segments, " +
            $"{machines.Length} machines, {templates.Count} spawn prefabs, {milk.Length} milks, {chocolate.Length} chocolate triggers, {pudding.Length} puddings.");
        return map;
    }

    private static MapFloor[] CaptureMapFloors(GameObject[] roots)
    {
        var samples = new List<MapFloor>();
        foreach (var collider in FindPlayComponents<BoxCollider>(roots)
                     .Where(item => item.enabled && !item.isTrigger && item.name.StartsWith("cookie_high.", StringComparison.Ordinal))
                     .OrderBy(SceneId, StringComparer.Ordinal))
        {
            Bounds bounds = collider.bounds;
            Vector3 origin = bounds.center + Vector3.up * (bounds.extents.y + 3);
            if (!collider.Raycast(new Ray(origin, Vector3.down), out RaycastHit hit, bounds.extents.y * 2 + 6) || hit.normal.y < 0.85f)
            {
                continue;
            }
            int region = (hit.point.x >= 0 ? 1 : 0) | (hit.point.z >= 0 ? 2 : 0) | (hit.point.y > -17 ? 4 : 0);
            if (samples.All(sample => sample.region != region))
            {
                samples.Add(new MapFloor
                {
                    id = SceneId(collider), region = region,
                    origin = origin, position = hit.point, normal = hit.normal, distance = hit.distance,
                });
            }
        }
        return samples.OrderBy(sample => sample.region).ToArray();
    }

    private AgentRecord CaptureAgent(JellyColliderAbsorb jelly, SkinnedMeshRenderer renderer)
    {
        NavMeshAgent agent = jelly.GetComponentInChildren<NavMeshAgent>();
        if (agent == null || !agent.enabled)
        {
            return null;
        }
        AIWaypointPatrol patrol = agent.GetComponent<AIWaypointPatrol>();
        WanderingAI wander = agent.GetComponent<WanderingAI>();
        bool patrolActive = patrol != null && patrol.enabled && patrol.waypoints.Length > 0;
        if (!patrolActive && (wander == null || !wander.enabled))
        {
            return null;
        }
        Animator animator = jelly.GetComponentInChildren<Animator>();
        AnimationClip walk = animator != null && animator.runtimeAnimatorController != null
            ? animator.runtimeAnimatorController.animationClips.FirstOrDefault(item =>
                item.name.IndexOf("walk", StringComparison.OrdinalIgnoreCase) >= 0) : null;
        return new AgentRecord
        {
            kind = patrolActive ? "patrol" : "wander",
            speed = agent.speed, acceleration = agent.acceleration, angularSpeed = agent.angularSpeed,
            radius = agent.radius, height = agent.height, baseOffset = agent.baseOffset,
            stoppingDistance = agent.stoppingDistance, priority = agent.avoidancePriority,
            areaMask = agent.areaMask, agentType = agent.agentTypeID,
            avoidance = agent.obstacleAvoidanceType != ObstacleAvoidanceType.NoObstacleAvoidance,
            rotate = agent.updateRotation,
            waypoints = patrolActive ? patrol.waypoints.Select(item => item.position).ToArray() : Array.Empty<Vector3>(),
            wait = patrolActive ? patrol.waitTime : 0,
            wanderRadius = wander != null ? wander.wanderRadius : 0,
            minWait = wander != null ? wander.minWaitTime : 0,
            maxWait = wander != null ? wander.maxWaitTime : 0,
            anchored = wander != null && wander.anchorToInitialPosition,
            motion = walk != null && renderer != null ? CaptureMotion(animator, renderer, walk) : null,
        };
    }

    private static PatrolSegment CapturePatrolSegment(AgentRecord agent, Vector3 from, Vector3 to)
    {
        var filter = new NavMeshQueryFilter { agentTypeID = agent.agentType, areaMask = agent.areaMask };
        var path = new NavMeshPath();
        bool sampled = NavMesh.SamplePosition(from, out NavMeshHit source, 3, filter);
        bool targetSampled = NavMesh.SamplePosition(to, out NavMeshHit target, 3, filter);
        bool valid = sampled && targetSampled && NavMesh.CalculatePath(source.position, target.position, filter, path);
        return new PatrolSegment
        {
            from = from, to = to, areaMask = agent.areaMask,
            status = valid ? path.status.ToString() : "PathInvalid",
            corners = valid ? path.corners : Array.Empty<Vector3>(),
        };
    }

    private PoseRecord CaptureMotion(Animator animator, SkinnedMeshRenderer renderer, AnimationClip clip, int frequency = 12)
    {
        string clipId = Reference(clip);
        string key = clipId + "|" + Reference(renderer.sharedMesh) + "|" + frequency;
        if (motionPoses.TryGetValue(key, out PoseRecord sequence))
        {
            return sequence;
        }
        var clone = Object.Instantiate(animator.gameObject);
        try
        {
            foreach (Cloth cloth in clone.GetComponentsInChildren<Cloth>())
            {
                Object.DestroyImmediate(cloth);
            }
            string relative = AnimationUtility.CalculateTransformPath(renderer.transform, animator.transform);
            Transform target = string.IsNullOrEmpty(relative) ? clone.transform : clone.transform.Find(relative);
            var skin = target.GetComponent<SkinnedMeshRenderer>();
            int count = Mathf.CeilToInt(clip.length * frequency) + 1;
            var frames = new string[count];
            for (int index = 0; index < count; ++index)
            {
                clip.SampleAnimation(clone, Mathf.Min(clip.length, (float)index / frequency));
                frames[index] = WritePose($"play/motion-{motionPoses.Count}-{index:00}.jgm", skin);
            }
            sequence = new PoseRecord { clipId = clipId, seconds = clip.length, frequency = frequency, frames = frames };
            motionPoses.Add(key, sequence);
            return sequence;
        }
        finally
        {
            Object.DestroyImmediate(clone);
        }
    }

    [Serializable] private sealed class MapRecord
    {
        public NavigationRecord navigation;
        public float[] areaCosts;
        public float radius, height, climb, slope;
        public MapLink[] links;
        public MapObstacle[] obstacles;
        public PatrolSegment[] patrolSegments;
        public MapFloor[] floorSamples;
        public MilkRecord[] milk;
        public FluidRecord[] chocolate;
        public PuddingRecord[] pudding;
        public MachineRecord[] machines;
        public PlayJelly[] templates;
    }
    [Serializable] private sealed class MapFloor
    {
        public string id;
        public int region;
        public Vector3 origin, position, normal;
        public float distance;
    }
    [Serializable] private sealed class MapLink
    {
        public string id;
        public Vector3 start, end;
        public int area, agentType;
        public bool bothWays;
    }
    [Serializable] private sealed class MapObstacle
    {
        public string id, shape;
        public Vector3 position, size;
        public float radius, height;
        public bool carving;
    }
    [Serializable] private sealed class PatrolSegment
    {
        public Vector3 from, to;
        public int areaMask;
        public string status;
        public Vector3[] corners;
    }
    [Serializable] private sealed class AgentRecord
    {
        public string kind;
        public float speed, acceleration, angularSpeed, radius, height, baseOffset, stoppingDistance;
        public int priority, areaMask, agentType;
        public bool rotate, avoidance, anchored;
        public float wait, wanderRadius, minWait, maxWait;
        public Vector3[] waypoints;
        public PoseRecord motion;
    }
    [Serializable] private sealed class PoseRecord
    {
        public string clipId;
        public float seconds;
        public int frequency;
        public string[] frames;
    }
    [Serializable] private sealed class MilkRecord
    {
        public PlayCollider collider;
        public float respawnSeconds;
        public string[] hiddenRenderers;
    }
    [Serializable] private sealed class FluidRecord
    {
        public PlayCollider collider;
        public float surfaceY, buoyancy, viscosity, interval, flow, waveSpeed, waveForce;
    }
    [Serializable] private sealed class PuddingRecord
    {
        public PlayCollider collider;
        public string rendererId;
        public PoseRecord motion;
    }
    [Serializable] private sealed class MachineRecord
    {
        public string id, clipId;
        public Vector3 position, pivot;
        public Quaternion rotation;
        public string[] rendererIds;
        public float clipSeconds, pitch, cooldown;
        public RotationKey[] rotationKeys;
        public WeightedPrefab[] choices;
    }
    [Serializable] private sealed class RotationKey { public float time, value, inTangent, outTangent; }
    [Serializable] private sealed class WeightedPrefab { public int index; public float weight; }
}
