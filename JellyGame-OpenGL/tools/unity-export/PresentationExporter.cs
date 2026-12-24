using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using TMPro;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.UI;
using Object = UnityEngine.Object;

public sealed partial class StageOneExporter
{
    private const int uiWidth = 1280, uiHeight = 720;
    private readonly List<UiLayer> uiLayers = new List<UiLayer>();
    private readonly List<UiClip> uiClips = new List<UiClip>();
    private Camera uiCamera;
    private Canvas uiCanvas;
    private GameObject[] uiRoots;
    private RenderTexture uiTarget;
    private bool showScore;

    public static void ExportPresentationBatch()
    {
        string[] args = Environment.GetCommandLineArgs();
        int index = Array.IndexOf(args, "-jelly-stage5-root");
        if (index < 0 || index + 1 == args.Length)
        {
            throw new ArgumentException("Specify -jelly-stage5-root followed by the Stage 4 export directory.");
        }
        new StageOneExporter(args[index + 1]).ExportPresentation();
    }

    private void ExportPresentation()
    {
        ExportUiScene("Main", () =>
        {
            var title = UiChild("AnyPressPanel");
            var prompt = UiChild(title, "AnyKeyImage");
            prompt.SetActive(false);
            CaptureUi("title", title);
            prompt.SetActive(true);
            CaptureUi("title-prompt", prompt);

            var loadingSettings = new SerializedObject(FindInUi<LoadingPanelAni>());
            var slideSettings = new SerializedObject(FindInUi<LoadingBGSlideAni>());
            var animation = new SerializedObject(FindInUi<LoadingCenterMultiAni>());
            var loadingBackground = (RectTransform)slideSettings.FindProperty("target").objectReferenceValue;
            loadingBackground.anchoredPosition = slideSettings.FindProperty("centerPos").vector2Value;
            var loadingLayer = CaptureUi("loading", loadingBackground.gameObject);
            loadingLayer.seconds = loadingSettings.FindProperty("loadingSeconds").floatValue;
            loadingLayer.slide = new Vector2(slideSettings.FindProperty("leftPos").vector2Value.x,
                slideSettings.FindProperty("rightPos").vector2Value.x) / uiCanvas.GetComponent<RectTransform>().rect.width;
            loadingLayer.scale = new[] { slideSettings.FindProperty("inDuration").floatValue,
                slideSettings.FindProperty("holdSeconds").floatValue, slideSettings.FindProperty("outDuration").floatValue };
            var loadingTargets = animation.FindProperty("targets");
            for (int index = 0; index < loadingTargets.arraySize; ++index)
            {
                var item = loadingTargets.GetArrayElementAtIndex(index);
                var rect = (RectTransform)item.FindPropertyRelative("rect").objectReferenceValue;
                var layer = CaptureUi($"loading-item-{index}", rect.gameObject);
                layer.order = rect.GetSiblingIndex();
                layer.seconds = item.FindPropertyRelative("delay").floatValue;
                layer.scale = new[] { animation.FindProperty("phase1StartScaleMul").floatValue, animation.FindProperty("phase1EndScaleMul").floatValue,
                    animation.FindProperty("phase3EndScaleMul").floatValue, animation.FindProperty("phase1Duration").floatValue,
                    animation.FindProperty("phase2Duration").floatValue, animation.FindProperty("phase3Duration").floatValue,
                    item.FindPropertyRelative("doPhase2").boolValue ? animation.FindProperty("shakeStrength").vector3Value.x : 0,
                    animation.FindProperty("shakeVibrato").intValue };
            }
            var menu = UiChild("MainMenuPanel");
            var cards = UiChild(menu, "Select");
            string[] names = { "StartBtn", "HelpBtn", "OptionBtn", "ExitBtn" };
            SetUiChildren(cards, false);
            CaptureUi("menu", menu);
            foreach (var name in names)
            {
                var card = UiChild(cards, name);
                card.SetActive(true);
                CaptureUi(name, menu, null, card);
                card.SetActive(false);
            }
            CaptureUi("title-help", UiChild("HelpPanel"), new[] { UiButton("close", UiChild("HelpPanel", "HelpExitButton")) });
            CaptureAudioOptions("title-audio", UiChild("OptionPanel"));
            var end = UiChild("GameEndPanel");
            CaptureUi("title-exit", end, new[] { UiButton("exit", UiChild(end, "OKButton")), UiButton("close", UiChild(end, "CancelButton")) });

            var sequence = FindInUi<ProloguePanelSequence>();
            var prologue = new SerializedObject(sequence);
            var steps = prologue.FindProperty("steps");
            float seconds = prologue.FindProperty("slideDuration").floatValue;
            for (int index = 0; index < steps.arraySize; ++index)
            {
                var step = steps.GetArrayElementAtIndex(index);
                var image = (RectTransform)step.FindPropertyRelative("image").objectReferenceValue;
                var center = (RectTransform)step.FindPropertyRelative("centerPos").objectReferenceValue;
                var initial = image.anchoredPosition;
                image.anchoredPosition = center.anchoredPosition;
                var layer = CaptureUi("prologue-" + index, image.gameObject);
                layer.seconds = seconds;
                layer.slide = (initial - center.anchoredPosition) / new Vector2(uiCanvas.GetComponent<RectTransform>().rect.width,
                    uiCanvas.GetComponent<RectTransform>().rect.height);
            }

            var sfx = FindInUi<PlaySFXAudio>();
            var bgm = GameObject.Find("BGMAudio").GetComponent<AudioSource>();
            AddUiClip("bgm", bgm.clip, bgm.volume, bgm.pitch, bgm.loop);
            AddUiClip("button", sfx.button1Audio, sfx.fxAudioSource.volume);
            AddUiClip("click", sfx.buttonClickAudio, sfx.fxAudioSource.volume);
            AddUiClip("button3", sfx.button3Audio, sfx.fxAudioSource.volume);
            AddUiClip("mix", sfx.colorMixAudio, sfx.fxAudioSource.volume);
            AddUiClip("mix2", sfx.colorMix2Audio, sfx.fxAudioSource.volume);
            AddUiClip("growth", sfx.scaleUpAudio, sfx.fxAudioSource.volume);
            AddUiClip("crash", sfx.crashAudio, sfx.fxAudioSource.volume);
            AddUiClip("jump", sfx.jumpAudio, sfx.fxAudioSource.volume);
            AddUiClip("clear", sfx.missionCompleteAudio, sfx.fxAudioSource.volume);
            AddUiClip("fail", sfx.failAudio, sfx.fxAudioSource.volume);
            AddUiClip("zoom-in", sfx.zoomInAudio, sfx.fxAudioSource.volume);
            AddUiClip("zoom-out", sfx.zoomOutAudio, sfx.fxAudioSource.volume);
            AddUiClip("walk", sfx.walkAudio, sfx.walkAudioSource.volume, 1, true);
            AddUiClip("machine", sfx.machineAudio, sfx.fxAudioSource.volume, sfx.machineSpeed);
        });

        ExportUiScene("Game", () =>
        {
            var gameSfx = FindInUi<PlaySFXAudio>();
            AddUiClip("milk", gameSfx.milkWalkAudio, gameSfx.walkAudioSource.volume, 1, true);
            var hud = UiChild("InGameUI");
            showScore = UiChild(hud, "Score").activeSelf;
            var topRight = UiChild(hud, "TopRightButtons");
            CaptureUi("hud-buttons", topRight, new[] {
                UiButton("settings", UiChild(topRight, "Button_Settings")),
                UiButton("help", UiChild(topRight, "Button_Menu"))
            });
            var timer = UiChild(hud, "Timer");
            var clockText = UiChild(timer, "Text_Timer");
            var clockLabel = clockText.GetComponent<TMP_Text>();
            foreach (char digit in "0123456789:")
            {
                clockLabel.text = digit.ToString();
                CaptureUi("clock-" + (int)digit, clockText);
            }
            clockText.SetActive(false);
            CaptureUi("hud-timer", timer, new[] { UiButton("text", clockText) });

            var mission = UiChild(hud, "InGamePanel");
            var goal = UiChild(mission, "JellyImage");
            var goalText = UiChild(mission, "JellyMissonText").GetComponent<Text>();
            var goalLevel = UiChild(goal, "JellyLVText").GetComponent<Text>();
            var currentJelly = UiChild(mission, "CurrentJelly");
            var currentLevel = UiChild(currentJelly, "JellyLVText");
            for (int level = 1; level <= 5; ++level)
            {
                currentLevel.GetComponent<Text>().text = "Lv." + level;
                CaptureUi("current-level-" + level, currentLevel);
            }
            currentLevel.SetActive(false);
            CaptureUi("hud-current", currentJelly, new[] { UiButton("text", currentLevel) });
            currentJelly.SetActive(false);
            UiChild(mission, "Circle").SetActive(true);
            for (int color = 0; color < 6; ++color)
            {
                goal.GetComponent<Image>().color = UiJellyColors[color];
                for (int level = 4; level <= 5; ++level)
                {
                    goalLevel.text = "Lv." + level;
                    goalText.text = UiJellyNames[color] + " 젤리 " + goalLevel.text + " 가 될거야!";
                    CaptureUi($"goal-{color}-{level}", mission);
                }
            }
            currentJelly.SetActive(true);
            currentLevel.SetActive(true);
            CaptureUi("hud-check", UiChild(goal, "CheckImage"));

            var help = UiChild("HelpPanel");
            CaptureUi("help", help, new[] { UiButton("close", UiChild(help, "HelpExitButton")) });
            var settings = UiChild("InGameSettingsPanel");
            var settingsScale = settings.transform.localScale;
            var options = UiChild(settings, "OptionPanel");
            options.SetActive(false);
            // The shipped build's cyan settings outline spans 458 x 584 pixels at 1280 x 720.
            // The current Unity scene spans 512 x 588 pixels after its prefab overrides.
            settings.transform.localScale = Vector3.Scale(settingsScale, new Vector3(458f / 512, 584f / 588, 1));
            CaptureUi("settings", settings, new[] {
                UiButton("close", UiChild(settings, "SettingExitButton")), UiButton("continue", UiChild(settings, "ContinueButton")),
                UiButton("audio", UiChild(settings, "SoundSettingButton")), UiButton("retry", UiChild(settings, "ReStartButton")),
                UiButton("exit", UiChild(settings, "GameEndButton"))
            });
            settings.transform.localScale = settingsScale;
            // This subpanel changed size independently of its parent between the build and source.
            options.transform.localScale = Vector3.Scale(options.transform.localScale, new Vector3(398f / 388, 398f / 465, 1));
            CaptureAudioOptions("audio", options);
            var menu = UiChild("Menu");
            CaptureUi("game-menu", menu, new[] { UiButton("title", UiChild(menu, "Button_ToTitle")),
                UiButton("exit", UiChild(menu, "Button_GameQuit")), UiButton("close", UiChild(menu, "Button_Menu")) });

            var result = UiChild("ResultPanel");
            var drop = new SerializedObject(result.GetComponent<UIDropBounce>());
            var dropTarget = (RectTransform)drop.FindProperty("target").objectReferenceValue;
            if (dropTarget == null) { dropTarget = result.GetComponent<RectTransform>(); }
            float dropDistance = (drop.FindProperty("startY").floatValue - dropTarget.anchoredPosition.y)
                / uiCanvas.GetComponent<RectTransform>().rect.height;
            var stars = result.GetComponentInChildren<ResultStarsUI>(true);
            var starFields = new SerializedObject(stars);
            var large = starFields.FindProperty("stars");
            var small = starFields.FindProperty("miniStars");
            var target = FindInUi<TargetStatusUI>();
            var labels = new[] { target.missionText1, target.missionText2, target.missionText3 };
            var buttons = new[] {
                UiButton("retry", UiChild(UiChild(result, "RestartBtn"), "Button (Legacy)")),
                UiButton("exit", UiChild(UiChild(result, "GameQuitBtn"), "Button (Legacy)"))
            };
            for (int index = 0; index < large.arraySize; ++index)
            {
                var star = (GameObject)large.GetArrayElementAtIndex(index).objectReferenceValue;
                CaptureUi("result-star-" + index, star);
                star.SetActive(false);
            }
            for (int count = 0; count <= 3; ++count)
            {
                ((GameObject)starFields.FindProperty("failTopImage").objectReferenceValue).SetActive(count == 0);
                ((GameObject)starFields.FindProperty("clearTopImage").objectReferenceValue).SetActive(count > 0);
                for (int index = 0; index < small.arraySize; ++index)
                {
                    ((GameObject)small.GetArrayElementAtIndex(index).objectReferenceValue).SetActive(index < count);
                }
                foreach (var label in labels) { label.gameObject.SetActive(false); }
                var layer = CaptureUi("result-" + count, result, buttons);
                layer.seconds = drop.FindProperty("duration").floatValue;
                layer.slide = new Vector2(0, dropDistance);
                foreach (var label in labels) { label.gameObject.SetActive(true); }
            }
            for (int color = 0; color < 6; ++color)
            {
                labels[0].text = UiJellyNames[color] + "색 젤리 만들기";
                CaptureUi("result-color-" + color, labels[0].gameObject);
            }
            for (int level = 4; level <= 5; ++level)
            {
                labels[1].text = "크기 Lv." + level + "레벨 만들기";
                CaptureUi("result-level-" + level, labels[1].gameObject);
            }
            labels[2].text = "120초 이내 클리어하기";
            CaptureUi("result-time", labels[2].gameObject);
            var pools = FindInUi<UIPoolManager>().prewarmPools;
            CaptureUiEffect("absorb", pools.Single(pool => pool.uiType == UIType.JellyEat));
            CaptureUiEffect("growth", pools.Single(pool => pool.uiType == UIType.ScaleIncrease));
            CaptureUiEffect("milk", pools.Single(pool => pool.uiType == UIType.MilkScaleDecrease));
        });

        WriteJson("presentation.json", new UiManifest { layers = uiLayers.ToArray(), clips = uiClips.ToArray(), showScore = showScore });
        WriteJson("presentation-assets.json", new Catalog { assets = assets.Values.ToArray() });
        Debug.Log($"Stage 5 exported {uiLayers.Count} UI layers and {uiClips.Count} original audio clips to {output}.");
    }

    private void ExportUiScene(string name, Action capture)
    {
        var scene = EditorSceneManager.OpenScene($"Assets/Scenes/{name}.unity", OpenSceneMode.Single);
        uiRoots = scene.GetRootGameObjects();
        uiCanvas = uiRoots.SelectMany(root => root.GetComponentsInChildren<Canvas>(true)).First(canvas => canvas.isRootCanvas);
        var cameraObject = new GameObject("Presentation export camera");
        uiCamera = cameraObject.AddComponent<Camera>();
        uiCamera.orthographic = true;
        uiCamera.orthographicSize = 5;
        uiCamera.clearFlags = CameraClearFlags.SolidColor;
        uiCamera.cullingMask = 1 << 31;
        uiCamera.transform.position = new Vector3(0, 0, -50);
        uiCanvas.renderMode = RenderMode.ScreenSpaceCamera;
        uiCanvas.worldCamera = uiCamera;
        uiCanvas.planeDistance = 10;
        foreach (var transform in uiCanvas.GetComponentsInChildren<Transform>(true)) { transform.gameObject.layer = 31; }
        uiCanvas.gameObject.SetActive(true);
        uiTarget = RenderTexture.GetTemporary(uiWidth, uiHeight, 24, RenderTextureFormat.ARGBHalf, RenderTextureReadWrite.Linear);
        uiCamera.targetTexture = uiTarget;
        try { capture(); }
        finally
        {
            RenderTexture.ReleaseTemporary(uiTarget);
            Object.DestroyImmediate(cameraObject);
            EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        }
    }

    private static readonly string[] UiJellyNames = { "빨강", "초록", "파랑", "청록", "자홍", "노랑" };
    private static readonly Color[] UiJellyColors = { Color.red, Color.green, Color.blue, Color.cyan, Color.magenta, Color.yellow };

    private T FindInUi<T>() where T : Component => uiRoots.SelectMany(root => root.GetComponentsInChildren<T>(true)).First();
    private GameObject UiChild(string name, string child = null)
    {
        var value = UiChild(uiCanvas.gameObject, name);
        return child == null ? value : UiChild(value, child);
    }

    private static GameObject UiChild(GameObject root, string name)
    {
        return root.GetComponentsInChildren<Transform>(true).First(t => t.name.Trim() == name).gameObject;
    }

    private static void SetUiChildren(GameObject root, bool active)
    {
        foreach (Transform child in root.transform) { child.gameObject.SetActive(active); }
    }

    private void CaptureAudioOptions(string name, GameObject options)
    {
        var bgm = UiChild(options, "OptionBGMSlider").GetComponent<Slider>();
        var sfx = UiChild(options, "OptionSFXSlider").GetComponent<Slider>();
        var sliders = new[] { bgm, sfx };
        bgm.value = 1;
        CaptureUi(name + "-fill", bgm.fillRect.gameObject);
        CaptureUi(name + "-handle", bgm.handleRect.gameObject);
        foreach (var slider in sliders)
        {
            slider.fillRect.gameObject.SetActive(false);
            slider.handleRect.gameObject.SetActive(false);
        }
        CaptureUi(name, options, new[] {
            UiButton("close", UiChild(options, "HelpExitButton")), UiButton("bgm", bgm.gameObject), UiButton("sfx", sfx.gameObject)
        });
        options.SetActive(false);
    }

    private void AddUiClip(string name, AudioClip clip, float gain, float pitch = 1, bool loop = false)
    {
        if (clip == null) { return; }
        string id = Reference(clip);
        uiClips.Add(new UiClip { name = name, id = id, file = assets[id].originalFile,
            seconds = clip.length, gain = gain, pitch = pitch, loop = loop });
    }

    private void CaptureUiEffect(string name, UIPoolManager.PoolDefinition pool)
    {
        var instance = (GameObject)PrefabUtility.InstantiatePrefab(pool.prefab, uiCanvas.transform);
        var effect = instance.GetComponent<UIFollowTarget>();
        var rect = instance.GetComponent<RectTransform>();
        rect.anchorMin = rect.anchorMax = Vector2.one * 0.5f;
        rect.anchoredPosition = Vector2.zero;
        instance.layer = 31;
        var layer = CaptureUi("effect-" + name, instance);
        layer.id = GlobalObjectId.GetGlobalObjectIdSlow(pool.prefab).ToString();
        layer.seconds = effect.duration;
        layer.poolSize = pool.initialSize;
        layer.worldOffset = effect.worldOffset;
        layer.scale = Enumerable.Range(0, 41).Select(index => effect.scaleCurve.Evaluate(index / 40f) * effect.maxScale).ToArray();
        layer.alpha = Enumerable.Range(0, 41).Select(index => effect.alphaCurve.Evaluate(index / 40f)).ToArray();
        Object.DestroyImmediate(instance);
    }

    private UiHit UiButton(string name, GameObject target) => new UiHit { name = name, target = target };

    private UiLayer CaptureUi(string name, GameObject selected, UiHit[] hits = null, GameObject isolated = null)
    {
        var changed = new List<(GameObject target, bool active)>();
        void Toggle(GameObject obj, bool active)
        {
            if (obj.activeSelf != active)
            {
                changed.Add((obj, obj.activeSelf));
                obj.SetActive(active);
            }
        }

        var subject = (isolated == null ? selected : isolated).transform;
        for (var item = subject; item != uiCanvas.transform; item = item.parent)
        {
            Toggle(item.gameObject, true);
            foreach (Transform other in item.parent)
            {
                if (other != item) { Toggle(other.gameObject, false); }
            }
        }
        var mutedParents = new List<Graphic>();
        for (var parent = subject.parent; parent != uiCanvas.transform; parent = parent.parent)
        {
            foreach (var graphic in parent.GetComponents<Graphic>())
            {
                if (graphic.enabled) { graphic.enabled = false; mutedParents.Add(graphic); }
            }
        }
        Canvas.ForceUpdateCanvases();
        foreach (var text in subject.GetComponentsInChildren<TMP_Text>()) { text.ForceMeshUpdate(); }
        Canvas.ForceUpdateCanvases();

        var layer = new UiLayer { name = name, file = $"ui/{name}.png", hits = hits ?? Array.Empty<UiHit>(),
            id = GlobalObjectId.GetGlobalObjectIdSlow(subject.gameObject).ToString(),
            sources = subject.GetComponentsInChildren<Graphic>().SelectMany(UiGraphicAssets)
                .Where(asset => asset != null).Distinct().Select(asset => new UiSource
                {
                    id = GlobalObjectId.GetGlobalObjectIdSlow(asset).ToString(),
                    path = AssetDatabase.GetAssetPath(asset)
                }).Where(asset => !string.IsNullOrEmpty(asset.path)).ToArray() };
        foreach (var hit in layer.hits)
        {
            var corners = new Vector3[4];
            ((RectTransform)hit.target.transform).GetWorldCorners(corners);
            var points = corners.Select(corner => uiCamera.WorldToViewportPoint(corner)).ToArray();
            hit.rect = Rect.MinMaxRect(points.Min(p => p.x), points.Min(p => p.y), points.Max(p => p.x), points.Max(p => p.y));
        }
        var black = RenderUi(Color.black);
        var white = RenderUi(Color.white);
        var pixels = new Color32[black.Length];
        int left = uiWidth, bottom = uiHeight, right = 0, top = 0;
        for (int index = 0; index < pixels.Length; ++index)
        {
            var difference = white[index] - black[index];
            float alpha = Mathf.Clamp01(1 - (difference.r + difference.g + difference.b) / 3);
            if (alpha <= 0.003f) { continue; }
            var rgb = black[index] / alpha;
            pixels[index] = new Color(Mathf.LinearToGammaSpace(rgb.r), Mathf.LinearToGammaSpace(rgb.g),
                Mathf.LinearToGammaSpace(rgb.b), alpha);
            int x = index % uiWidth, y = index / uiWidth;
            left = Math.Min(left, x); bottom = Math.Min(bottom, y);
            right = Math.Max(right, x + 1); top = Math.Max(top, y + 1);
        }
        if (right <= left || top <= bottom) { throw new InvalidOperationException("Empty UI layer: " + name); }
        var cropped = new Texture2D(right - left, top - bottom, TextureFormat.RGBA32, false);
        var croppedPixels = new Color32[cropped.width * cropped.height];
        for (int row = bottom; row < top; ++row)
        {
            Array.Copy(pixels, row * uiWidth + left, croppedPixels, (row - bottom) * cropped.width, cropped.width);
        }
        cropped.SetPixels32(croppedPixels);
        cropped.Apply();
        File.WriteAllBytes(Destination(layer.file), cropped.EncodeToPNG());
        Object.DestroyImmediate(cropped);
        layer.rect = Rect.MinMaxRect((float)left / uiWidth, (float)bottom / uiHeight, (float)right / uiWidth, (float)top / uiHeight);
        uiLayers.Add(layer);
        foreach (var graphic in mutedParents) { graphic.enabled = true; }
        for (int index = changed.Count - 1; index >= 0; --index) { changed[index].target.SetActive(changed[index].active); }
        return layer;
    }

    private Color[] RenderUi(Color backdrop)
    {
        uiCamera.backgroundColor = backdrop;
        var request = new RenderPipeline.StandardRequest { destination = uiTarget };
        RenderPipeline.SubmitRenderRequest(uiCamera, request);
        var before = RenderTexture.active;
        var pixels = new Texture2D(uiWidth, uiHeight, TextureFormat.RGBAHalf, false, true);
        try
        {
            RenderTexture.active = uiTarget;
            pixels.ReadPixels(new Rect(0, 0, uiWidth, uiHeight), 0, 0);
            return pixels.GetPixels();
        }
        finally
        {
            RenderTexture.active = before;
            Object.DestroyImmediate(pixels);
        }
    }

    private static IEnumerable<Object> UiGraphicAssets(Graphic graphic)
    {
        if (graphic is Image image) { yield return image.sprite; }
        if (graphic is RawImage raw) { yield return raw.texture; }
        if (graphic is Text text) { yield return text.font; }
        if (graphic is TMP_Text tmp) { yield return tmp.font; yield return tmp.fontSharedMaterial; }
    }

    [Serializable] private sealed class UiManifest { public UiLayer[] layers; public UiClip[] clips; public bool showScore; }
    [Serializable] private sealed class UiLayer
    {
        public string name, file, id;
        public Rect rect;
        public UiHit[] hits;
        public float seconds;
        public int order, poolSize;
        public Vector2 slide;
        public Vector3 worldOffset;
        public float[] scale, alpha;
        public UiSource[] sources;
    }
    [Serializable] private sealed class UiSource { public string id, path; }
    [Serializable] private sealed class UiHit
    {
        public string name;
        public Rect rect;
        [NonSerialized] public GameObject target;
    }
    [Serializable] private sealed class UiClip
    {
        public string name, id, file;
        public float seconds, pitch, gain;
        public bool loop;
    }
}
