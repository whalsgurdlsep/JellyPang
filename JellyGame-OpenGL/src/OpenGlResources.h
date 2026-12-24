#pragma once

#include "ContentSource.h"

#include <glad/glad.h>
#include <GLFW/glfw3.h>
#include <glm/gtc/type_ptr.hpp>

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <wincodec.h>
#include <wrl/client.h>

#include <algorithm>
#include <cstddef>
#include <fstream>
#include <memory>
#include <stdexcept>

namespace StageRender {
using namespace StageAsset;
using Microsoft::WRL::ComPtr;
namespace fs = std::filesystem;

inline void CheckImageResult(HRESULT result, const fs::path& path)
{
    if (FAILED(result)) {
        throw std::runtime_error("WIC image load failed: " + path.u8string() + " (" + std::to_string(result) + ")");
    }
}

struct Texture {
    GLuint handle = 0;
    Texture() { glGenTextures(1, &handle); }
    ~Texture() { glDeleteTextures(1, &handle); }
    Texture(const Texture&) = delete;
    Texture& operator=(const Texture&) = delete;
};

inline GLint WrapMode(const std::string& name)
{
    if (name == "Repeat") {
        return GL_REPEAT;
    }
    if (name == "Mirror") {
        return GL_MIRRORED_REPEAT;
    }
    return GL_CLAMP_TO_EDGE;
}

inline std::unique_ptr<Texture> LoadTexture(IWICImagingFactory* factory, const fs::path& path, bool srgb,
    bool point, GLint wrapU, GLint wrapV)
{
    ComPtr<IWICBitmapDecoder> decoder;
    ComPtr<IWICBitmapFrameDecode> frame;
    ComPtr<IWICFormatConverter> converter;
    CheckImageResult(factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ,
        WICDecodeMetadataCacheOnDemand, &decoder), path);
    CheckImageResult(decoder->GetFrame(0, &frame), path);
    CheckImageResult(factory->CreateFormatConverter(&converter), path);
    CheckImageResult(converter->Initialize(frame.Get(), GUID_WICPixelFormat32bppRGBA,
        WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom), path);
    UINT width = 0, height = 0;
    CheckImageResult(converter->GetSize(&width, &height), path);
    if (width == 0 || height == 0 || width > 16384 || height > 16384) {
        throw std::runtime_error("Unsupported texture size: " + path.u8string());
    }
    const UINT stride = width * 4;
    std::vector<BYTE> pixels(static_cast<std::size_t>(stride) * height);
    CheckImageResult(converter->CopyPixels(nullptr, stride, static_cast<UINT>(pixels.size()), pixels.data()), path);
    // Unity UVs start at the bottom. WIC writes the top row first.
    for (UINT row = 0; row < height / 2; ++row) {
        const auto begin = pixels.begin() + static_cast<std::ptrdiff_t>(row) * stride;
        std::swap_ranges(begin, begin + stride,
            pixels.begin() + static_cast<std::ptrdiff_t>(height - 1 - row) * stride);
    }
    auto texture = std::make_unique<Texture>();
    glBindTexture(GL_TEXTURE_2D, texture->handle);
    glTexImage2D(GL_TEXTURE_2D, 0, srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8, width, height, 0,
        GL_RGBA, GL_UNSIGNED_BYTE, pixels.data());
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, point ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, point ? GL_NEAREST : GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, wrapU);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, wrapV);
    return texture;
}

class MeshBuffer {
public:
    explicit MeshBuffer(const Geometry& geometry, bool dynamic = false)
        : submeshes(geometry.submeshes), count(geometry.vertices.size())
    {
        glGenVertexArrays(1, &vao);
        glGenBuffers(1, &vertexBuffer);
        glGenBuffers(1, &indexBuffer);
        glBindVertexArray(vao);
        glBindBuffer(GL_ARRAY_BUFFER, vertexBuffer);
        glBufferData(GL_ARRAY_BUFFER, geometry.vertices.size() * sizeof(Vertex), geometry.vertices.data(),
            dynamic ? GL_DYNAMIC_DRAW : GL_STATIC_DRAW);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), nullptr);
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, sizeof(Vertex), reinterpret_cast<void*>(offsetof(Vertex, uv)));
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(2, 3, GL_FLOAT, GL_FALSE, sizeof(Vertex), reinterpret_cast<void*>(offsetof(Vertex, normal)));
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(3, 4, GL_FLOAT, GL_FALSE, sizeof(Vertex), reinterpret_cast<void*>(offsetof(Vertex, tangent)));
        glEnableVertexAttribArray(3);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, indexBuffer);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, geometry.indices.size() * sizeof(unsigned int), geometry.indices.data(), GL_STATIC_DRAW);
        SetBounds(geometry.vertices);
    }

    ~MeshBuffer()
    {
        glDeleteBuffers(1, &indexBuffer);
        glDeleteBuffers(1, &vertexBuffer);
        glDeleteVertexArrays(1, &vao);
    }

    MeshBuffer(const MeshBuffer&) = delete;
    MeshBuffer& operator=(const MeshBuffer&) = delete;

    void UpdateVertices(const std::vector<Vertex>& vertices)
    {
        if (vertices.size() != count) {
            throw std::runtime_error("Skinned pose changed vertex count.");
        }
        glBindBuffer(GL_ARRAY_BUFFER, vertexBuffer);
        glBufferSubData(GL_ARRAY_BUFFER, 0, vertices.size() * sizeof(Vertex), vertices.data());
        SetBounds(vertices);
    }

    void Draw(std::size_t slot) const
    {
        const auto& submesh = submeshes.at(slot);
        glBindVertexArray(vao);
        glDrawElements(GL_TRIANGLES, static_cast<GLsizei>(submesh.count), GL_UNSIGNED_INT,
            reinterpret_cast<void*>(static_cast<std::size_t>(submesh.first) * sizeof(unsigned int)));
    }

    std::vector<Submesh> submeshes;
    glm::vec3 boundsMin{}, boundsMax{};

private:
    void SetBounds(const std::vector<Vertex>& vertices)
    {
        if (vertices.empty()) {
            return;
        }
        boundsMin = boundsMax = vertices.front().position;
        for (const auto& vertex : vertices) {
            boundsMin = glm::min(boundsMin, vertex.position);
            boundsMax = glm::max(boundsMax, vertex.position);
        }
    }

    std::size_t count;
    GLuint vao = 0, vertexBuffer = 0, indexBuffer = 0;
};

struct Material {
    glm::vec4 color = glm::vec4(1);
    glm::vec2 scale = glm::vec2(1), offset = glm::vec2(0);
    std::shared_ptr<Texture> texture;
};

struct Draw {
    glm::mat4 model;
    std::shared_ptr<MeshBuffer> mesh;
    std::vector<Material> materials;
};

class SampleProgram {
public:
    SampleProgram()
    {
        constexpr auto vertex = R"(#version 330 core
layout(location = 0) in vec3 position;
layout(location = 1) in vec2 uv;
uniform mat4 mvp;
uniform vec2 uvScale, uvOffset;
uniform int mode;
out vec2 textureUv;
void main()
{
    textureUv = uv * uvScale + uvOffset;
    if (mode == 3) {
        vec2 point = uv - 0.5;
        textureUv = vec2(dot(point, vec2(uvOffset.y, -uvOffset.x)), dot(point, uvOffset)) + 0.5;
    }
    gl_Position = mvp * vec4(position, 1.0);
}
)";
        constexpr auto fragment = R"(#version 330 core
uniform sampler2D image;
uniform vec4 tint;
uniform int mode;
in vec2 textureUv;
out vec4 color;
void main()
{
    if (mode == 0) {
        color = tint;
    } else if (mode == 1) {
        color = texture(image, textureUv) * tint;
    } else if (mode == 3) {
        float x = abs(textureUv.x - 0.5);
        float y = textureUv.y;
        float alpha = float((y >= 0.0 && y < 0.5 && x < 0.14) || (y >= 0.5 && x <= (1.0 - y) * 0.95));
        color = vec4(tint.rgb, tint.a * alpha);
    } else {
        float distanceValue = texture(image, textureUv).a;
        float width = max(fwidth(distanceValue) * 0.5, 0.006);
        color = vec4(tint.rgb, tint.a * smoothstep(0.5 - width, 0.5 + width, distanceValue));
    }
}
)";
        const GLuint vertexShader = Compile(GL_VERTEX_SHADER, vertex);
        GLuint fragmentShader = 0;
        try {
            fragmentShader = Compile(GL_FRAGMENT_SHADER, fragment);
        } catch (...) {
            glDeleteShader(vertexShader);
            throw;
        }
        program = glCreateProgram();
        glAttachShader(program, vertexShader);
        glAttachShader(program, fragmentShader);
        glLinkProgram(program);
        glDeleteShader(vertexShader);
        glDeleteShader(fragmentShader);
        GLint linked = GL_FALSE;
        glGetProgramiv(program, GL_LINK_STATUS, &linked);
        if (linked != GL_TRUE) {
            char log[1024]{};
            glGetProgramInfoLog(program, sizeof(log), nullptr, log);
            glDeleteProgram(program);
            throw std::runtime_error(std::string("Stage 1 program link: ") + log);
        }
        mvp = glGetUniformLocation(program, "mvp");
        tint = glGetUniformLocation(program, "tint");
        mode = glGetUniformLocation(program, "mode");
        scale = glGetUniformLocation(program, "uvScale");
        offset = glGetUniformLocation(program, "uvOffset");
    }

    ~SampleProgram() { glDeleteProgram(program); }
    SampleProgram(const SampleProgram&) = delete;
    SampleProgram& operator=(const SampleProgram&) = delete;

    void Apply(const glm::mat4& transform, const Material& material, int drawMode) const
    {
        glUseProgram(program);
        glUniformMatrix4fv(mvp, 1, GL_FALSE, glm::value_ptr(transform));
        glUniform4fv(tint, 1, glm::value_ptr(material.color));
        glUniform2fv(scale, 1, glm::value_ptr(material.scale));
        glUniform2fv(offset, 1, glm::value_ptr(material.offset));
        glUniform1i(mode, drawMode);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, material.texture ? material.texture->handle : 0);
    }

private:
    static GLuint Compile(GLenum type, const char* source)
    {
        const GLuint shader = glCreateShader(type);
        glShaderSource(shader, 1, &source, nullptr);
        glCompileShader(shader);
        GLint compiled = GL_FALSE;
        glGetShaderiv(shader, GL_COMPILE_STATUS, &compiled);
        if (compiled != GL_TRUE) {
            char log[1024]{};
            glGetShaderInfoLog(shader, sizeof(log), nullptr, log);
            glDeleteShader(shader);
            throw std::runtime_error(std::string("Stage 1 shader compile: ") + log);
        }
        return shader;
    }

    GLuint program = 0;
    GLint mvp = 0, tint = 0, mode = 0, scale = 0, offset = 0;
};

inline void Capture(const fs::path& path, int width, int height)
{
    std::vector<unsigned char> pixels(static_cast<std::size_t>(width) * height * 3);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, width, height, GL_RGB, GL_UNSIGNED_BYTE, pixels.data());
    std::ofstream image(path, std::ios::binary);
    image.exceptions(std::ios::failbit | std::ios::badbit);
    image << "P6\n" << width << " " << height << "\n255\n";
    for (int row = height - 1; row >= 0; --row) {
        image.write(reinterpret_cast<const char*>(pixels.data() + static_cast<std::size_t>(row) * width * 3), width * 3);
    }
}

inline void CaptureImage(IWICImagingFactory* factory, const fs::path& path, int width, int height)
{
    if (path.extension() != L".png") {
        Capture(path, width, height);
        return;
    }
    const auto stride = static_cast<UINT>(width * 3);
    std::vector<BYTE> pixels(static_cast<std::size_t>(stride) * height);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, width, height, GL_BGR, GL_UNSIGNED_BYTE, pixels.data());
    for (int row = 0; row < height / 2; ++row) {
        const auto first = pixels.begin() + static_cast<std::ptrdiff_t>(row) * stride;
        const auto last = pixels.begin() + static_cast<std::ptrdiff_t>(height - 1 - row) * stride;
        std::swap_ranges(first, first + stride, last);
    }
    ComPtr<IWICStream> stream;
    ComPtr<IWICBitmapEncoder> encoder;
    ComPtr<IWICBitmapFrameEncode> frame;
    CheckImageResult(factory->CreateStream(&stream), path);
    CheckImageResult(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE), path);
    CheckImageResult(factory->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder), path);
    CheckImageResult(encoder->Initialize(stream.Get(), WICBitmapEncoderNoCache), path);
    CheckImageResult(encoder->CreateNewFrame(&frame, nullptr), path);
    CheckImageResult(frame->Initialize(nullptr), path);
    CheckImageResult(frame->SetSize(width, height), path);
    auto format = GUID_WICPixelFormat24bppBGR;
    CheckImageResult(frame->SetPixelFormat(&format), path);
    if (format != GUID_WICPixelFormat24bppBGR) {
        throw std::runtime_error("PNG encoder did not accept the screen pixel format.");
    }
    CheckImageResult(frame->WritePixels(height, stride, static_cast<UINT>(pixels.size()), pixels.data()), path);
    CheckImageResult(frame->Commit(), path);
    CheckImageResult(encoder->Commit(), path);
}

struct GlfwLifetime {
    ~GlfwLifetime() { glfwTerminate(); }
};

struct ComLifetime {
    ~ComLifetime() { CoUninitialize(); }
};

}
