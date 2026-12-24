#include <glad/glad.h>

#include <glm/glm.hpp>
#include <glm/gtc/matrix_transform.hpp>
#include <glm/gtc/type_ptr.hpp>

#include <cstdio>
#include <cwchar>
#include <exception>

#include "GlfwPlayPlatform.h"
#include "UnitySamplePreview.h"
#include "WindowsGameClient.h"

namespace {
int RunPrototype();

GLuint CompileShader(GLenum type, const char* source)
{
    const GLuint shader = glCreateShader(type);
    glShaderSource(shader, 1, &source, nullptr);
    glCompileShader(shader);

    GLint compiled = GL_FALSE;
    glGetShaderiv(shader, GL_COMPILE_STATUS, &compiled);
    if (compiled == GL_TRUE) {
        return shader;
    }

    char log[1024]{};
    glGetShaderInfoLog(shader, sizeof(log), nullptr, log);
    std::fprintf(stderr, "Shader compilation failed:\n%s\n", log);
    glDeleteShader(shader);
    return 0;
}

GLuint CreateSceneProgram()
{
    const char* vertexSource = R"(#version 330 core
layout(location = 0) in vec3 position;
uniform mat4 uMvp;

void main()
{
    gl_Position = uMvp * vec4(position, 1.0);
}
)";

    const char* fragmentSource = R"(#version 330 core
uniform vec3 uColor;
out vec4 fragmentColor;

void main()
{
    fragmentColor = vec4(uColor, 1.0);
}
)";

    const GLuint vertexShader = CompileShader(GL_VERTEX_SHADER, vertexSource);
    if (vertexShader == 0) {
        return 0;
    }

    const GLuint fragmentShader = CompileShader(GL_FRAGMENT_SHADER, fragmentSource);
    if (fragmentShader == 0) {
        glDeleteShader(vertexShader);
        return 0;
    }

    const GLuint program = glCreateProgram();
    glAttachShader(program, vertexShader);
    glAttachShader(program, fragmentShader);
    glLinkProgram(program);
    glDeleteShader(vertexShader);
    glDeleteShader(fragmentShader);

    GLint linked = GL_FALSE;
    glGetProgramiv(program, GL_LINK_STATUS, &linked);
    if (linked == GL_TRUE) {
        return program;
    }

    char log[1024]{};
    glGetProgramInfoLog(program, sizeof(log), nullptr, log);
    std::fprintf(stderr, "Program linking failed:\n%s\n", log);
    glDeleteProgram(program);
    return 0;
}
}

int wmain(int argc, wchar_t** argv)
{
    const auto hasMode = [&](const wchar_t* name) {
        return argc > 1 && std::wcscmp(argv[1], name) == 0;
    };
    if (argc == 1) {
        const auto executable = std::filesystem::absolute(argv[0]).parent_path();
        const auto developmentData = std::filesystem::path(L"build/unity-export/Stage 4 \ud654\uba74");
        for (const auto& data : {executable / L"content", developmentData,
                executable.parent_path().parent_path().parent_path() / developmentData}) {
            if (std::filesystem::exists(data / L"presentation.json") &&
                std::filesystem::exists(data / L"play.json")) {
                return RunPlayScene(data, {}, {}, false, false, 5, {});
            }
        }
    }
    const bool stageFive = hasMode(L"--stage5-play") || hasMode(L"--stage5-verify");
    const bool stageFour = hasMode(L"--stage4-play") || hasMode(L"--stage4-verify");
    const bool stageThree = hasMode(L"--stage3-play") || hasMode(L"--stage3-verify");
    if (stageFive || stageFour || stageThree || hasMode(L"--stage2-play") || hasMode(L"--stage2-verify")) {
        const bool verify = hasMode(L"--stage2-verify") || hasMode(L"--stage3-verify") ||
            hasMode(L"--stage4-verify") || hasMode(L"--stage5-verify");
        if (argc < 3 || argc % 2 == 0) {
            std::fprintf(stderr, "Usage: JellyGameOpenGL --stage{2,3,4,5}-{play,verify} <export> [--trace <csv>] "
                "[--capture <png-or-ppm>] [--checkpoint scale] [--view <comparison-or-screen>]\n");
            return 1;
        }
        std::filesystem::path trace, capture, snapshots;
        std::wstring_view view;
        bool checkpoint = false, hostReplay = false;
        for (int index = 3; index < argc; index += 2) {
            if (std::wcscmp(argv[index], L"--trace") == 0) {
                trace = argv[index + 1];
            } else if (!verify && std::wcscmp(argv[index], L"--capture") == 0) {
                capture = argv[index + 1];
            } else if (!verify && stageFour && snapshots.empty() &&
                (std::wcscmp(argv[index], L"--snapshots") == 0 || std::wcscmp(argv[index], L"--host-replay") == 0)) {
                hostReplay = std::wcscmp(argv[index], L"--host-replay") == 0;
                snapshots = argv[index + 1];
            } else if (!verify && (stageFour || stageFive) && std::wcscmp(argv[index], L"--view") == 0) {
                view = argv[index + 1];
            } else if (!verify && std::wcscmp(argv[index], L"--checkpoint") == 0 &&
                       std::wcscmp(argv[index + 1], L"scale") == 0) {
                checkpoint = true;
            } else {
                std::fprintf(stderr, "Unknown play-scene argument.\n");
                return 1;
            }
        }
        if (!snapshots.empty() && (checkpoint || !view.empty())) {
            std::fprintf(stderr, "Snapshot playback cannot use a checkpoint or comparison view.\n");
            return 1;
        }
        if (!view.empty() && (capture.empty() || checkpoint)) {
            std::fprintf(stderr, "Comparison views require --capture and cannot be combined with --checkpoint.\n");
            return 1;
        }
        return RunPlayScene(argv[2], trace, capture, checkpoint, verify, stageFive ? 5 : stageFour ? 4 : stageThree ? 3 : 2, view, snapshots, hostReplay);
    }

    if (argc > 1 && std::wcscmp(argv[1], L"--stage1-sample") == 0) {
        if (argc < 3 || argc % 2 == 0) {
            std::fprintf(stderr, "Usage: JellyGameOpenGL --stage1-sample <export> [--capture <ppm>] [--trace <csv>]\n");
            return 1;
        }
        std::filesystem::path capturePath, tracePath;
        for (int index = 3; index < argc; index += 2) {
            if (std::wcscmp(argv[index], L"--capture") == 0) {
                capturePath = argv[index + 1];
            } else if (std::wcscmp(argv[index], L"--trace") == 0) {
                tracePath = argv[index + 1];
            } else {
                std::fprintf(stderr, "Unknown stage-one argument.\n");
                return 1;
            }
        }
        return RunStageOneSample(argv[2], capturePath, tracePath);
    }

    try {
        return RunPrototype();
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
}

namespace {
int RunPrototype()
{
    GlfwPlayPlatform platform("JellyGame OpenGL", true, false);
    glEnable(GL_DEPTH_TEST);
    glClearColor(0.10f, 0.16f, 0.23f, 1.0f);

    const GLuint program = CreateSceneProgram();
    if (program == 0) {
        return 1;
    }

    constexpr float vertices[][3] = {
        {-4.0f,  0.0f, -4.0f}, // 0  Floor
        { 4.0f,  0.0f, -4.0f},
        { 4.0f,  0.0f,  4.0f},
        {-4.0f,  0.0f,  4.0f},
        {-0.5f, -0.5f, -0.5f}, // 4  Unit cube
        { 0.5f, -0.5f, -0.5f},
        { 0.5f,  0.5f, -0.5f},
        {-0.5f,  0.5f, -0.5f},
        {-0.5f, -0.5f,  0.5f},
        { 0.5f, -0.5f,  0.5f},
        { 0.5f,  0.5f,  0.5f},
        {-0.5f,  0.5f,  0.5f}
    };

    constexpr GLuint indices[] = {
         0,  2,  1,   0,  3,  2, // Floor
         8,  9, 10,   8, 10, 11, // Front
         9,  5,  6,   9,  6, 10, // Right
         5,  4,  7,   5,  7,  6, // Back
         4,  8, 11,   4, 11,  7, // Left
        11, 10,  6,  11,  6,  7, // Top
         4,  5,  9,   4,  9,  8  // Bottom
    };

    GLuint vao = 0, vbo = 0, ebo = 0;
    glGenVertexArrays(1, &vao);
    glGenBuffers(1, &vbo);
    glGenBuffers(1, &ebo);

    glBindVertexArray(vao);
    glBindBuffer(GL_ARRAY_BUFFER, vbo);
    glBufferData(GL_ARRAY_BUFFER, sizeof(vertices), vertices, GL_STATIC_DRAW);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(vertices[0]), nullptr);
    glEnableVertexAttribArray(0);

    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ebo);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER, sizeof(indices), indices, GL_STATIC_DRAW);

    glUseProgram(program);
    const GLint mvpLocation = glGetUniformLocation(program, "uMvp");
    const GLint colorLocation = glGetUniformLocation(program, "uColor");

    constexpr float playerRestY = 0.5f;
    constexpr float floorLimit = 3.5f;
    constexpr float moveSpeed = 3.0f;
    constexpr float jumpSpeed = 5.0f;
    constexpr float gravity = 14.0f;

    glm::vec3 playerPosition(0.0f, playerRestY, 0.0f);
    float verticalSpeed = 0.0f;
    bool grounded = true;
    platform.ResetFrameTime();

    const glm::vec3 worldUp(0.0f, 1.0f, 0.0f);
    const glm::vec3 cameraOffset(4.0f, 3.0f, 6.0f);
    const glm::vec3 cameraForward = glm::normalize(glm::vec3(-cameraOffset.x, 0.0f, -cameraOffset.z));
    const glm::vec3 cameraRight = glm::cross(cameraForward, worldUp);

    constexpr GLsizei floorIndexCount = 6;
    constexpr GLsizei indicesPerFace = 6;
    constexpr float faceShade[] = { 0.82f, 0.62f, 0.75f, 0.58f, 1.0f, 0.55f };

    constexpr float playerHalfSize = 0.5f;
    constexpr float jellyHalfSize = 0.3f;

    const glm::vec3 jellyPosition(1.5f, jellyHalfSize, -1.0f);
    const glm::vec3 maxCenterDistance(playerHalfSize + jellyHalfSize);
    const glm::mat4 jellyModel = glm::scale(
        glm::translate(glm::mat4(1.0f), jellyPosition),
        glm::vec3(jellyHalfSize * 2.0f));

    bool jellyAbsorbed = false;
    int score = 0;

    while (!platform.ShouldClose()) {
        const auto framebufferSize = platform.FramebufferSize();
        const auto width = framebufferSize.x;
        const auto height = framebufferSize.y;
        if (width == 0 || height == 0) {
            platform.WaitEvents();
            continue;
        }

        const float deltaTime = glm::clamp(static_cast<float>(platform.FrameSeconds()), 0.0f, 0.05f);
        const auto input = platform.ReadInput().game;
        const auto moveDirection = cameraForward * input.axes.y + cameraRight * input.axes.x;

        if (glm::dot(moveDirection, moveDirection) > 0.0f) {
            playerPosition += glm::normalize(moveDirection) * moveSpeed * deltaTime;
            playerPosition.x = glm::clamp(playerPosition.x, -floorLimit, floorLimit);
            playerPosition.z = glm::clamp(playerPosition.z, -floorLimit, floorLimit);
        }

        if (grounded && input.jump) {
            verticalSpeed = jumpSpeed;
            grounded = false;
        }

        if (!grounded) {
            verticalSpeed -= gravity * deltaTime;
            playerPosition.y += verticalSpeed * deltaTime;

            if (verticalSpeed <= 0.0f && playerPosition.y <= playerRestY) {
                playerPosition.y = playerRestY;
                verticalSpeed = 0.0f;
                grounded = true;
            }
        }

        if (!jellyAbsorbed &&
            glm::all(glm::lessThanEqual(glm::abs(playerPosition - jellyPosition),
                maxCenterDistance))) {
            jellyAbsorbed = true;
            score += 100;
            std::printf("Jelly absorbed! Score: %d\n", score);
            std::fflush(stdout);
        }

        const glm::vec3 cameraTarget(playerPosition.x, 0.0f, playerPosition.z);
        const glm::mat4 view = glm::lookAt(cameraTarget + cameraOffset, cameraTarget, worldUp);
        const glm::mat4 cubeModel = glm::translate(glm::mat4(1.0f), playerPosition);

        glViewport(0, 0, width, height);
        glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

        const float aspect = static_cast<float>(width) / static_cast<float>(height);
        const glm::mat4 projection = glm::perspective(glm::radians(45.0f), aspect, 0.1f, 100.0f);
        const glm::mat4 viewProjection = projection * view;

        glUniformMatrix4fv(mvpLocation, 1, GL_FALSE, glm::value_ptr(viewProjection));
        glUniform3f(colorLocation, 0.32f, 0.52f, 0.38f);
        glDrawElements(GL_TRIANGLES, floorIndexCount, GL_UNSIGNED_INT, nullptr);

        const glm::mat4 cubeMvp = viewProjection * cubeModel;
        glUniformMatrix4fv(mvpLocation, 1, GL_FALSE, glm::value_ptr(cubeMvp));
        for (int face = 0; face < 6; ++face) {
            const float shade = faceShade[face];
            glUniform3f(colorLocation, shade, 0.65f * shade, 0.20f * shade);

            const auto byteOffset = (floorIndexCount + face * indicesPerFace) * sizeof(GLuint);
            glDrawElements(GL_TRIANGLES, indicesPerFace, GL_UNSIGNED_INT,
                reinterpret_cast<const void*>(byteOffset));
        }

        if (!jellyAbsorbed) {
            const glm::mat4 jellyMvp = viewProjection * jellyModel;
            glUniformMatrix4fv(mvpLocation, 1, GL_FALSE, glm::value_ptr(jellyMvp));
            glUniform3f(colorLocation, 0.15f, 0.85f, 0.95f);

            const auto byteOffset = floorIndexCount * sizeof(GLuint);
            glDrawElements(GL_TRIANGLES, 6 * indicesPerFace, GL_UNSIGNED_INT,
                reinterpret_cast<const void*>(byteOffset));
        }

        platform.Present();
        platform.PollEvents();
    }

    glUseProgram(0);
    glDeleteVertexArrays(1, &vao);
    glDeleteBuffers(1, &vbo);
    glDeleteBuffers(1, &ebo);
    glDeleteProgram(program);

    return 0;
}
}
