// SPDX-License-Identifier: AGPL-3.0-only
// 比較用の小さな C++ プログラム (平らにする処理)。
// 元の commit 603cb5395bc763e01f1399c09bc5a924adb9ba1b (603cb53) の
// plugins/nama-tune/HarmonicEngine.h の renderHarmonic (renderWithEngine 経由) と、
// plugins/shared/NamaPitchAnalysis.h の analyze を
// 固定した設定で走らせ、48kHz モノラルの 32bit float WAV に出す。
// ヘッダーは ../voice-lab/cpp/plugins/ に書き出したものを読む。
#include "HarmonicEngine.h"

namespace juce {
const char* juce_compilationDate = __DATE__;
const char* juce_compilationTime = __TIME__;
}

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <string>
#include <vector>

namespace {

struct WavData {
    double sampleRate = 48000.0;
    std::vector<float> samples;
};

bool readWavFloat32(const std::string& path, WavData& out) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return false;
    std::vector<unsigned char> bytes((std::istreambuf_iterator<char>(in)),
                                     std::istreambuf_iterator<char>());
    if (bytes.size() < 44) return false;
    auto u16 = [&](size_t p) -> uint16_t {
        return (uint16_t) bytes[p] | ((uint16_t) bytes[p + 1] << 8);
    };
    auto u32 = [&](size_t p) -> uint32_t {
        return (uint32_t) bytes[p] | ((uint32_t) bytes[p + 1] << 8)
             | ((uint32_t) bytes[p + 2] << 16) | ((uint32_t) bytes[p + 3] << 24);
    };
    if (std::string((const char*) bytes.data(), 4) != "RIFF"
        || std::string((const char*) bytes.data() + 8, 4) != "WAVE")
        return false;
    size_t pos = 12;
    uint16_t format = 0, channels = 0, bits = 0;
    uint32_t rate = 0;
    const unsigned char* dataPtr = nullptr;
    uint32_t dataSize = 0;
    while (pos + 8 <= bytes.size()) {
        const std::string id((const char*) bytes.data() + pos, 4);
        const uint32_t size = u32(pos + 4);
        const size_t body = pos + 8;
        if (id == "fmt " && size >= 16 && body + 16 <= bytes.size()) {
            format = u16(body);
            channels = u16(body + 2);
            rate = u32(body + 4);
            bits = u16(body + 14);
            if (format == 0xFFFE && size >= 40 && body + 26 <= bytes.size())
                format = u16(body + 24);
        } else if (id == "data") {
            dataPtr = bytes.data() + body;
            dataSize = (uint32_t) std::min<size_t>(size, bytes.size() - body);
            break;
        }
        pos = body + size + (size & 1u);
    }
    if (!dataPtr || format != 3 || channels != 1 || bits != 32 || rate == 0)
        return false;
    out.sampleRate = (double) rate;
    const size_t count = dataSize / 4;
    out.samples.resize(count);
    for (size_t i = 0; i < count; ++i) {
        uint32_t bits32 = (uint32_t) dataPtr[i * 4]
                        | ((uint32_t) dataPtr[i * 4 + 1] << 8)
                        | ((uint32_t) dataPtr[i * 4 + 2] << 16)
                        | ((uint32_t) dataPtr[i * 4 + 3] << 24);
        float v;
        std::memcpy(&v, &bits32, sizeof(v));
        out.samples[i] = v;
    }
    return true;
}

bool writeWavFloat32(const std::string& path, const std::vector<float>& samples, double sr) {
    std::ofstream out(path, std::ios::binary);
    if (!out) return false;
    const uint32_t rate = (uint32_t) sr;
    const uint32_t dataBytes = (uint32_t) (samples.size() * 4);
    auto w16 = [&](uint16_t v) { out.put((char) (v & 0xff)); out.put((char) (v >> 8)); };
    auto w32 = [&](uint32_t v) {
        out.put((char) (v & 0xff)); out.put((char) ((v >> 8) & 0xff));
        out.put((char) ((v >> 16) & 0xff)); out.put((char) ((v >> 24) & 0xff));
    };
    out.write("RIFF", 4); w32(36 + dataBytes); out.write("WAVE", 4);
    out.write("fmt ", 4); w32(16); w16(3); w16(1); w32(rate); w32(rate * 4);
    w16(4); w16(32);
    out.write("data", 4); w32(dataBytes);
    for (float v : samples) {
        uint32_t bits32 = 0;
        std::memcpy(&bits32, &v, sizeof(bits32));
        w32(bits32);
    }
    return true;
}

float medianOfFloats(std::vector<float> v) {
    if (v.empty()) return 0.0f;
    std::sort(v.begin(), v.end());
    const size_t n = v.size();
    return n % 2 == 1 ? v[n / 2] : 0.5f * (v[n / 2 - 1] + v[n / 2]);
}

// PitchFlatten.h の analyzeFlatten と同じ種類選び。
int chooseInputType(const float* mono, int numSamples, double rate) {
    auto wide = nama::pitch::analyze(mono, numSamples, rate, 3);
    std::vector<float> wideVoiced;
    for (float f : wide.f0)
        if (f > 0.0f && std::isfinite(f)) wideVoiced.push_back(f);
    const float initialMedian = medianOfFloats(std::move(wideVoiced));
    if (initialMedian > 0.0f) {
        if (initialMedian >= 250.0f) return 0;
        if (initialMedian >= 150.0f) return 1;
        if (initialMedian >= 95.0f) return 2;
        return 4;
    }
    return 3;
}

} // namespace

int main(int argc, char** argv) {
    if (argc < 6) {
        std::cerr << "usage: flatten_ref <in.wav> <out.wav> <note> <strength> <inputType> [raiseCorrections=1]\n";
        return 2;
    }
    WavData wav;
    if (!readWavFloat32(argv[1], wav)) {
        std::cerr << "failed to read float32 mono WAV\n";
        return 1;
    }
    const int numSamples = (int) wav.samples.size();
    const double sr = wav.sampleRate;
    const double note = std::atof(argv[3]);
    const float strength = (float) std::atof(argv[4]);
    int type = std::atoi(argv[5]);
    if (type < 0 || type > 4)
        type = chooseInputType(wav.samples.data(), numSamples, sr);

    nama::pitch::Analysis analysis = nama::pitch::analyze(wav.samples.data(), numSamples, sr, type);

    namatune::Settings settings;
    settings.engine = 1;
    settings.midiSynthesis = 1;
    settings.retuneMs = 5.0f;
    settings.formant = 1.0f;
    settings.formantShift = 0.0f;
    settings.mix = 1.0f;
    settings.outputDb = 0.0f;
    settings.delta = false;
    settings.bypass = false;
    settings.match = false;
    settings.curveAmount = 0.0f;
    settings.vibratoAmount = 0.0f;
    settings.testRatio = 0.0f;
    settings.strength = strength;
    settings.inputType = type;

    auto targets = std::make_shared<namatune::MidiRegionTargets>();
    targets->timeline.events.push_back({ 0.0, (int) std::lround(note), 0.0 });
    targets->timeline.available = true;
    targets->playbackStart = 0.0;
    targets->sourceStart = 0.0;
    targets->globalFirstEventTime = 0.0;
    const double duration = (double) numSamples / sr;
    targets->playbackDuration = duration;
    targets->sourceDuration = duration;
    settings.midiTargets = targets;

    juce::AudioBuffer<float> source(1, numSamples);
    if (numSamples > 0)
        std::copy(wav.samples.begin(), wav.samples.end(), source.getWritePointer(0));

    juce::AudioBuffer<float> out = namatune::renderWithEngine(analysis, source, settings);
    if (out.getNumSamples() != numSamples) {
        std::cerr << "unexpected output length\n";
        return 1;
    }
    if (!writeWavFloat32(argv[2], std::vector<float>(out.getReadPointer(0),
                                                     out.getReadPointer(0) + numSamples), sr)) {
        std::cerr << "failed to write output WAV\n";
        return 1;
    }
    return 0;
}
