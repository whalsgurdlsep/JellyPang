#include "GameAudio.h"

#define MINIAUDIO_IMPLEMENTATION
#define MA_NO_ENCODING
#define MA_NO_GENERATION
#include <miniaudio.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <limits>
#include <list>
#include <map>
#include <stdexcept>
#include <type_traits>

#ifdef __ANDROID__
#include <android/log.h>
#endif

namespace StageFive {
namespace {
struct ContentVfs {
    // miniaudio treats the VFS pointer as a pointer to its first member.
    ma_vfs_callbacks callbacks{};
    const StageAsset::ContentSource* content;

    explicit ContentVfs(const StageAsset::ContentSource& source) : content(&source)
    {
        callbacks.onOpen = Open;
        callbacks.onClose = Close;
        callbacks.onRead = Read;
        callbacks.onSeek = Seek;
        callbacks.onTell = Tell;
        callbacks.onInfo = Info;
    }

    static ma_result Open(ma_vfs* vfs, const char* path, ma_uint32 mode, ma_vfs_file* handle)
    {
        if (mode != MA_OPEN_MODE_READ) {
            return MA_ACCESS_DENIED;
        }
        try {
            const auto& source = *static_cast<ContentVfs*>(vfs)->content;
            auto file = source.Open(std::filesystem::u8path(path));
            file->exceptions(std::ios::goodbit);
            *handle = file.release();
            return MA_SUCCESS;
        } catch (...) {
            return MA_DOES_NOT_EXIST;
        }
    }

    static ma_result Close(ma_vfs*, ma_vfs_file handle)
    {
        delete static_cast<std::istream*>(handle);
        return MA_SUCCESS;
    }

    static ma_result Read(ma_vfs*, ma_vfs_file handle, void* destination, std::size_t length, std::size_t* bytesRead)
    {
        if (length > (std::numeric_limits<std::streamsize>::max)()) {
            return MA_INVALID_ARGS;
        }
        auto& file = *static_cast<std::istream*>(handle);
        file.read(static_cast<char*>(destination), static_cast<std::streamsize>(length));
        *bytesRead = static_cast<std::size_t>(file.gcount());
        if (file.bad()) {
            return MA_IO_ERROR;
        }
        return *bytesRead == 0 && file.eof() ? MA_AT_END : MA_SUCCESS;
    }

    static ma_result Seek(ma_vfs*, ma_vfs_file handle, ma_int64 offset, ma_seek_origin origin)
    {
        auto& file = *static_cast<std::istream*>(handle);
        const auto direction = origin == ma_seek_origin_start ? std::ios::beg :
            (origin == ma_seek_origin_current ? std::ios::cur : std::ios::end);
        file.clear();
        file.seekg(offset, direction);
        return file ? MA_SUCCESS : MA_BAD_SEEK;
    }

    static ma_result Tell(ma_vfs*, ma_vfs_file handle, ma_int64* cursor)
    {
        auto& file = *static_cast<std::istream*>(handle);
        if (file.bad()) {
            return MA_IO_ERROR;
        }
        file.clear();
        const auto position = file.tellg();
        if (position < 0) {
            return MA_BAD_SEEK;
        }
        *cursor = static_cast<ma_int64>(position);
        return MA_SUCCESS;
    }

    static ma_result Info(ma_vfs* vfs, ma_vfs_file handle, ma_file_info* info)
    {
        ma_int64 position = 0;
        if (Tell(vfs, handle, &position) != MA_SUCCESS) {
            return MA_BAD_SEEK;
        }
        ma_int64 length = 0;
        const auto sizeResult = Seek(vfs, handle, 0, ma_seek_origin_end) == MA_SUCCESS ?
            Tell(vfs, handle, &length) : MA_BAD_SEEK;
        if (Seek(vfs, handle, position, ma_seek_origin_start) != MA_SUCCESS || sizeResult != MA_SUCCESS) {
            return MA_BAD_SEEK;
        }
        info->sizeInBytes = static_cast<ma_uint64>(length);
        return MA_SUCCESS;
    }
};
static_assert(std::is_standard_layout_v<ContentVfs>);

float Gain(float slider)
{
    const float decibels = slider <= 0.001f ? -80.0f : -40.0f + 40.0f * slider;
    return std::pow(10.0f, decibels / 20.0f);
}

struct Clip {
    std::string path;
    float seconds, gain, pitch;
    bool loop;
};

Clip ReadClip(const StageAsset::Json& source)
{
    return {source.at("file").get<std::string>(),
        source.at("seconds"), source.at("gain"), source.at("pitch"), source.at("loop")};
}

class Voice {
public:
    ~Voice()
    {
        if (loaded) {
            ma_sound_uninit(&sound);
        }
    }

    ma_sound sound{};
    bool loaded = false;
};
}

struct Audio::State {
    State(const StageAsset::ContentSource& source, bool silent, bool muteOutput)
        : content(source), vfs(content)
    {
        auto config = ma_engine_config_init();
        config.listenerCount = 1;
        config.channels = 2;
        config.sampleRate = 48000;
        config.noDevice = silent;
        config.noAutoStart = muteOutput;
        config.pResourceManagerVFS = &vfs;
        if (ma_engine_init(&config, &engine) != MA_SUCCESS) {
#ifdef __ANDROID__
            __android_log_print(ANDROID_LOG_WARN, "JellyGameAudio", "audio output initialization failed");
#endif
            std::cerr << "No audio output available. Gameplay will continue without sound.\n";
            return;
        }
        ready = true;
        musicReady = ma_sound_group_init(&engine, 0, nullptr, &musicGroup) == MA_SUCCESS;
        effectsReady = ma_sound_group_init(&engine, 0, nullptr, &effectsGroup) == MA_SUCCESS;
        if (auto* device = ma_engine_get_device(&engine)) {
            if (muteOutput && (ma_device_set_master_volume(device, 0.0f) != MA_SUCCESS ||
                ma_engine_start(&engine) != MA_SUCCESS)) {
#ifdef __ANDROID__
                __android_log_print(ANDROID_LOG_WARN, "JellyGameAudio", "muted audio output failed to start");
#endif
                std::cerr << "Could not start muted audio output.\n";
                return;
            }
            outputAvailable = true;
#ifdef __ANDROID__
            __android_log_print(ANDROID_LOG_INFO, "JellyGameAudio", "audio backend=%s muted=%d",
                ma_get_backend_name(ma_device_get_context(device)->backend), muteOutput);
#endif
        }
    }

    ~State()
    {
        music.reset();
        footsteps.reset();
        voices.clear();
        if (effectsReady) {
            ma_sound_group_uninit(&effectsGroup);
        }
        if (musicReady) {
            ma_sound_group_uninit(&musicGroup);
        }
        if (ready) {
            ma_engine_uninit(&engine);
        }
    }

    std::unique_ptr<Voice> Start(std::string_view name, bool bgm)
    {
        const auto entry = clips.find(name);
        if (entry == clips.end() || !(bgm ? musicReady : effectsReady)) {
            return {};
        }
        const auto& clip = entry->second;
        auto voice = std::make_unique<Voice>();
        const auto flags = MA_SOUND_FLAG_NO_SPATIALIZATION | (bgm ? MA_SOUND_FLAG_STREAM : MA_SOUND_FLAG_DECODE);
        if (ma_sound_init_from_file(&engine, clip.path.c_str(), flags,
            bgm ? &musicGroup : &effectsGroup, nullptr, &voice->sound) != MA_SUCCESS) {
#ifdef __ANDROID__
            __android_log_print(ANDROID_LOG_WARN, "JellyGameAudio", "audio could not decode %s", entry->first.c_str());
#endif
            std::cerr << "Unable to decode sound " << name << '\n';
            return {};
        }
        voice->loaded = true;
        ma_sound_set_looping(&voice->sound, clip.loop);
        ma_sound_set_volume(&voice->sound, clip.gain);
        ma_sound_set_pitch(&voice->sound, clip.pitch);
        if (ma_sound_start(&voice->sound) != MA_SUCCESS) {
            std::cerr << "Unable to start sound " << name << '\n';
            return {};
        }
        return voice;
    }

    StageAsset::ContentSource content;
    ContentVfs vfs;
    ma_engine engine{};
    ma_sound_group musicGroup{}, effectsGroup{};
    bool ready = false, musicReady = false, effectsReady = false, onMilk = false;
    bool outputAvailable = false, suspended = false;
    std::map<std::string, Clip, std::less<>> clips;
    std::unique_ptr<Voice> music, footsteps;
    std::list<std::unique_ptr<Voice>> voices;
};

Audio::Audio(const std::filesystem::path& root, const StageAsset::Json& clips, bool silent)
    : Audio(StageAsset::ContentSource(root), clips, silent)
{
}

Audio::Audio(const StageAsset::ContentSource& content, const StageAsset::Json& clips, bool silent, bool muteOutput)
    : state(std::make_unique<State>(content, silent, muteOutput))
{
    for (const auto& source : clips) {
        state->clips.emplace(source.at("name").get<std::string>(), ReadClip(source));
    }
    SetVolume(true, 0.5f);
    SetVolume(false, 0.5f);
}

Audio::~Audio() = default;

void Audio::RestartMusic()
{
    state->music.reset();
    state->music = state->Start("bgm", true);
#ifdef __ANDROID__
    if (state->outputAvailable) {
        __android_log_print(ANDROID_LOG_INFO, "JellyGameAudio", "audio music_restarted=%d", state->music != nullptr);
    }
#endif
}

void Audio::Play(std::string_view name)
{
    constexpr std::size_t queueLimit = 48;
    state->voices.remove_if([](const auto& voice) { return ma_sound_at_end(&voice->sound) != 0; });
    if (auto voice = state->Start(name, false)) {
        if (state->voices.size() >= queueLimit) {
            state->voices.pop_front();
        }
        state->voices.push_back(std::move(voice));
    }
}

void Audio::SetFootsteps(bool moving, bool milk)
{
    if (!moving) {
        state->footsteps.reset();
        return;
    }
    if (state->footsteps && state->onMilk == milk) {
        return;
    }
    state->footsteps.reset();
    state->onMilk = milk;
    state->footsteps = state->Start(milk ? "milk" : "walk", false);
}

void Audio::SetVolume(bool music, float slider)
{
    if (music ? state->musicReady : state->effectsReady) {
        ma_sound_group_set_volume(music ? &state->musicGroup : &state->effectsGroup, Gain(slider));
    }
}

void Audio::SetSuspended(bool suspended)
{
    if (!state->outputAvailable || state->suspended == suspended) {
        return;
    }
    const auto result = suspended ? ma_engine_stop(&state->engine) : ma_engine_start(&state->engine);
    if (result != MA_SUCCESS) {
#ifdef __ANDROID__
        __android_log_print(ANDROID_LOG_WARN, "JellyGameAudio", "audio suspension change failed suspended=%d result=%d",
            suspended, static_cast<int>(result));
#endif
        std::cerr << (suspended ? "Could not suspend audio output.\n" : "Could not resume audio output.\n");
        return;
    }
    state->suspended = suspended;
#ifdef __ANDROID__
    __android_log_print(ANDROID_LOG_INFO, "JellyGameAudio", "audio suspended=%d mixed_frames=%llu",
        suspended, static_cast<unsigned long long>(ma_engine_get_time_in_pcm_frames(&state->engine)));
#endif
}

void Audio::Verify(const std::filesystem::path& root, const StageAsset::Json& clips)
{
    Verify(StageAsset::ContentSource(root), clips);
}

void Audio::Verify(const StageAsset::ContentSource& content, const StageAsset::Json& clips)
{
    ContentVfs vfs(content);
    for (const auto& source : clips) {
        const auto clip = ReadClip(source);
        ma_decoder decoder{};
        if (ma_decoder_init_vfs(&vfs, clip.path.c_str(), nullptr, &decoder) != MA_SUCCESS) {
            throw std::runtime_error("Could not decode original clip: " + clip.path);
        }
        ma_uint64 frames = 0;
        const auto length = ma_decoder_get_length_in_pcm_frames(&decoder, &frames);
        const auto seconds = static_cast<double>(frames) / decoder.outputSampleRate;
        ma_decoder_uninit(&decoder);
        if (length != MA_SUCCESS || frames == 0 || std::abs(seconds - clip.seconds) > 0.12) {
            throw std::runtime_error("Mismatched original clip duration: " + clip.path);
        }
    }
    Audio audio(content, clips, true);
    audio.RestartMusic();
    std::array<float, 8192> pcm{};
    if (!audio.state->music || !ma_sound_is_looping(&audio.state->music->sound) ||
        ma_engine_read_pcm_frames(&audio.state->engine, pcm.data(), pcm.size() / 2, nullptr) != MA_SUCCESS ||
        std::none_of(pcm.begin(), pcm.end(), [](float sample) { return std::abs(sample) > 0.00001f; })) {
        throw std::runtime_error("Stage 5 streamed background music produced no PCM output.");
    }
    audio.Play("button");
    audio.Play("jump");
    audio.SetFootsteps(true, false);
    if (!audio.state->footsteps || audio.state->voices.size() != 2 ||
        !ma_sound_is_looping(&audio.state->footsteps->sound) ||
        std::abs(Gain(0.5f) - 0.1f) > 0.0001f || std::abs(Gain(0) - 0.0001f) > 0.000001f) {
        throw std::runtime_error("Stage 5 audio channels, overlapping voices, or slider mapping failed.");
    }
    audio.SetFootsteps(true, true);
    if (!audio.state->footsteps || !audio.state->onMilk || !ma_sound_is_looping(&audio.state->footsteps->sound)) {
        throw std::runtime_error("Stage 5 milk loop did not replace walking footsteps.");
    }
    auto& milk = audio.state->footsteps->sound;
    ma_uint64 length = 0, cursor = 0;
    if (ma_sound_get_length_in_pcm_frames(&milk, &length) != MA_SUCCESS || length <= 256 ||
        ma_sound_seek_to_pcm_frame(&milk, length - 256) != MA_SUCCESS ||
        ma_engine_read_pcm_frames(&audio.state->engine, pcm.data(), pcm.size() / 2, nullptr) != MA_SUCCESS ||
        ma_sound_get_cursor_in_pcm_frames(&milk, &cursor) != MA_SUCCESS || cursor >= length - 256 ||
        !ma_sound_is_playing(&milk)) {
        throw std::runtime_error("Stage 5 milk loop did not wrap at the clip boundary.");
    }
    audio.SetFootsteps(false, false);
    if (audio.state->footsteps) {
        throw std::runtime_error("Stage 5 footsteps continued after stopping.");
    }
    audio.SetVolume(true, 0.25f);
    audio.SetVolume(false, 0.75f);
    audio.RestartMusic();
    if (!audio.state->music || ma_sound_get_cursor_in_pcm_frames(&audio.state->music->sound, &cursor) != MA_SUCCESS ||
        cursor != 0) {
        throw std::runtime_error("Stage 5 background music did not restart at the beginning.");
    }
    if (std::abs(ma_sound_group_get_volume(&audio.state->musicGroup) - Gain(0.25f)) > 0.0001f ||
        std::abs(ma_sound_group_get_volume(&audio.state->effectsGroup) - Gain(0.75f)) > 0.0001f) {
        throw std::runtime_error("Stage 5 volume settings did not survive a scene change.");
    }
#ifdef __ANDROID__
    __android_log_print(ANDROID_LOG_INFO, "JellyGameAudio",
        "audio verified clips=%zu loop_wrapping=1 overlap=1 mixer_gains=1", clips.size());
#endif
    std::cout << "Decoded " << clips.size() << " original audio clips and verified loop wrapping, SFX overlap and persistent mixer gains.\n";
}
}
