// SPDX-License-Identifier: AGPL-3.0-only
// 比較用の小さな C++ プログラム。
// 元の commit 603cb53 の plugins/shared/NamaPitchAnalysis.h と
// plugins/nama-sampler/PitchFlatten.h の analyzeFlatten と同じ処理を走らせ、
// 結果を JSON で出す。ヘッダーは ../voice-lab/cpp/ に書き出したものを読む。
#include "NamaPitchAnalysis.h"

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
    uint16_t format = 0, channels = 0, bits = 0, blockAlign = 0;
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
            blockAlign = u16(body + 12);
            bits = u16(body + 14);
            if (format == 0xFFFE && size >= 40 && body + 26 <= bytes.size()) {
                // WAVE_FORMAT_EXTENSIBLE: サブフォーマットの先頭 2 バイト
                format = u16(body + 24);
            }
        } else if (id == "data") {
            dataPtr = bytes.data() + body;
            dataSize = (uint32_t) std::min<size_t>(size, bytes.size() - body);
            break;
        }
        pos = body + size + (size & 1u);
    }
    if (!dataPtr || format != 3 || channels != 1 || bits != 32 || rate == 0)
        return false;
    if (!(blockAlign == 4 || blockAlign == 0) && channels != 1) return false;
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

// PitchFlatten.h の medianOfFloats と同じ。
float medianOfFloats(std::vector<float> v) {
    if (v.empty()) return 0.0f;
    std::sort(v.begin(), v.end());
    const size_t n = v.size();
    return n % 2 == 1 ? v[n / 2] : 0.5f * (v[n / 2 - 1] + v[n / 2]);
}

struct FlattenCopy {
    int state = 0; // 0 unmeasurable, 1 done
    int inputType = 3;
    double sampleRate = 48000.0;
    double hopSeconds = 0.005;
    float medianNote = 0.0f;
    std::vector<float> pitchCents;
    std::vector<unsigned char> voiced;
    std::vector<double> noteStarts;
    std::vector<double> noteTargets;
};

// PitchFlatten.h の analyzeFlatten の本体と同じ (スレッドとキャッシュは無い)。
FlattenCopy analyzeFlattenCopy(const float* mono, int numSamples, double sr) {
    FlattenCopy result;
    const double rate = (std::isfinite(sr) && sr >= 8000.0) ? sr : 48000.0;
    result.sampleRate = rate;
    result.hopSeconds = 0.005;
    result.inputType = 3;
    result.state = 0;
    if (mono == nullptr || numSamples <= 0) return result;

    auto wide = nama::pitch::analyze(mono, numSamples, rate, 3);
    std::vector<float> wideVoiced;
    for (float f : wide.f0)
        if (f > 0.0f && std::isfinite(f)) wideVoiced.push_back(f);
    const float initialMedian = medianOfFloats(std::move(wideVoiced));
    int type = 3;
    if (initialMedian > 0.0f) {
        if (initialMedian >= 250.0f) type = 0;
        else if (initialMedian >= 150.0f) type = 1;
        else if (initialMedian >= 95.0f) type = 2;
        else type = 4;
    }
    result.inputType = type;

    nama::pitch::Analysis analysis = (type == 3)
        ? std::move(wide)
        : nama::pitch::analyze(mono, numSamples, rate, type);

    const double duration = double(numSamples) / rate;
    const int gridCount = std::max(1, (int) std::floor(duration / result.hopSeconds + 1.0e-9) + 1);
    result.pitchCents.assign((size_t) gridCount, 0.0f);
    result.voiced.assign((size_t) gridCount, 0);
    int voicedCount = 0;
    std::vector<float> voicedNotes;
    for (int i = 0; i < gridCount; ++i) {
        const double t = double(i) * result.hopSeconds;
        const float f = analysis.f0At(t);
        if (f > 0.0f && std::isfinite(f)) {
            const double note = 69.0 + 12.0 * std::log2(double(f) / 440.0);
            result.pitchCents[(size_t) i] = (float)(note * 100.0);
            result.voiced[(size_t) i] = 1;
            voicedNotes.push_back((float) note);
            ++voicedCount;
        }
    }
    result.medianNote = medianOfFloats(std::move(voicedNotes));

    double envHop = 0.0;
    const auto env = nama::pitch::envelopeDb(mono, numSamples, rate, envHop);
    const float floorDb = nama::pitch::noiseFloorDb(env);
    auto amp = nama::pitch::amplitudeOnsets(env, envHop, floorDb);
    std::vector<nama::pitch::OnsetCand> ampVoiced;
    for (const auto& c : amp)
        if (nama::pitch::anyVoiced(analysis, c.t, c.t + 0.120, 0.005))
            ampVoiced.push_back(c);
    const double endTime = duration;
    auto pitch = nama::pitch::pitchOnsets(analysis, endTime);
    const auto merged = nama::pitch::mergeOnsets(std::move(ampVoiced), std::move(pitch));

    result.noteStarts.push_back(0.0);
    for (const auto& c : merged) {
        if (!(c.t > 0.03 && c.t < endTime - 0.01)) continue;
        if (c.t - result.noteStarts.back() > 0.03)
            result.noteStarts.push_back(c.t);
    }
    result.noteTargets.assign(result.noteStarts.size(), 0.0);
    const double fallbackTarget = result.medianNote > 0.0f
        ? std::round((double) result.medianNote) : 0.0;
    double previousTarget = 0.0;
    bool havePrevious = false;
    for (size_t n = 0; n < result.noteStarts.size(); ++n) {
        const double start = result.noteStarts[n];
        const bool last = n + 1 == result.noteStarts.size();
        const double end = last ? endTime : result.noteStarts[n + 1];
        std::vector<float> notes;
        for (int i = 0; i < gridCount; ++i) {
            if (!result.voiced[(size_t) i]) continue;
            const double t = double(i) * result.hopSeconds;
            if (t < start) continue;
            if (last ? t > end + 1.0e-9 : t >= end) continue;
            notes.push_back(result.pitchCents[(size_t) i] / 100.0f);
        }
        double target = 0.0;
        if (!notes.empty())
            target = std::round((double) medianOfFloats(std::move(notes)));
        else if (havePrevious)
            target = previousTarget;
        else
            target = fallbackTarget;
        result.noteTargets[n] = target;
        previousTarget = target;
        havePrevious = true;
    }

    if (gridCount <= 0
        || double(voicedCount) < 0.05 * double(gridCount)
        || double(voicedCount) * result.hopSeconds < 0.2 - 1.0e-9) {
        result.state = 0;
    } else {
        result.state = 1;
    }
    return result;
}

void writeFloatArray(std::ostream& os, const std::vector<float>& v) {
    os << "[";
    for (size_t i = 0; i < v.size(); ++i) {
        if (i) os << ",";
        if (std::isfinite(v[i])) os << v[i];
        else os << "null";
    }
    os << "]";
}
void writeDoubleArray(std::ostream& os, const std::vector<double>& v) {
    os << "[";
    for (size_t i = 0; i < v.size(); ++i) {
        if (i) os << ",";
        if (std::isfinite(v[i])) os << v[i];
        else os << "null";
    }
    os << "]";
}
void writeByteArray(std::ostream& os, const std::vector<unsigned char>& v) {
    os << "[";
    for (size_t i = 0; i < v.size(); ++i) {
        if (i) os << ",";
        os << (int) v[i];
    }
    os << "]";
}

} // namespace

int main(int argc, char** argv) {
    if (argc < 3) {
        std::cerr << "usage: pitch_ref <input.wav> <output.json>\n";
        return 2;
    }
    WavData wav;
    if (!readWavFloat32(argv[1], wav)) {
        std::cerr << "failed to read float32 mono WAV\n";
        return 1;
    }
    const int n = (int) wav.samples.size();
    const double sr = wav.sampleRate;

    std::ofstream out(argv[2]);
    if (!out) {
        std::cerr << "failed to open output\n";
        return 1;
    }
    out.precision(9);
    out << "{\"sampleRate\":" << sr << ",\"numSamples\":" << n << ",\"flatten\":{";
    const FlattenCopy fl = analyzeFlattenCopy(wav.samples.data(), n, sr);
    out << "\"state\":\"" << (fl.state == 1 ? "done" : "unmeasurable") << "\""
        << ",\"inputType\":" << fl.inputType
        << ",\"sampleRate\":" << fl.sampleRate
        << ",\"hopSeconds\":" << fl.hopSeconds
        << ",\"medianNote\":" << fl.medianNote
        << ",\"pitchCents\":";
    writeFloatArray(out, fl.pitchCents);
    out << ",\"voiced\":"; writeByteArray(out, fl.voiced);
    out << ",\"noteStarts\":"; writeDoubleArray(out, fl.noteStarts);
    out << ",\"noteTargets\":"; writeDoubleArray(out, fl.noteTargets);
    out << "},\"types\":[";
    for (int type = 0; type <= 4; ++type) {
        if (type) out << ",";
        const auto a = nama::pitch::analyze(wav.samples.data(), n, sr, type);
        out << "{\"inputType\":" << type
            << ",\"valid\":" << (a.valid ? "true" : "false")
            << ",\"times\":"; writeFloatArray(out, a.times);
        out << ",\"f0\":"; writeFloatArray(out, a.f0);
        out << ",\"period\":"; writeFloatArray(out, a.period);
        out << ",\"guardActive\":"; writeByteArray(out, a.guardActive);
        out << ",\"guardHold\":"; writeByteArray(out, a.guardHold);
        out << ",\"marksCount\":" << a.marks.size();
        out << ",\"markPeriod\":"; writeDoubleArray(out, a.markPeriod);
        out << "}";
    }
    out << "]}\n";
    return 0;
}
