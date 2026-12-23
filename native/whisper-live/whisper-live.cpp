// whisper-live: keeps one Whisper model loaded and transcribes what comes on stdin, for Jolty's dictation.
// It is built next to whisper-cli by .github/workflows/whisper.yml. No port, no file, no network: only stdin and stdout.
//
// A request is one header line, then the prompt (UTF-8), then the sound (16 kHz mono, signed 16-bit little endian):
//   <id> <live|final> <lang|auto> <samples> <prompt bytes>\n
// An answer is one line of JSON: {"id":1,"text":"...","lang":"ro","ms":430}
// or {"id":1,"error":"..."}. The first line is {"ready":true}.
// "final" uses the same settings as whisper-cli (beam search, temperature fallback). "live" is one quick greedy pass and is
// dropped with "error":"dropped" as soon as another request arrives. The end of stdin ends the program.
#include "whisper.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#ifdef _WIN32
#define NOMINMAX
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#endif

struct Request {
    long long id = 0;
    bool live = false;
    std::string lang;
    std::string prompt;
    std::vector<float> pcm;
};

static std::mutex mtx;
static std::condition_variable arrived;
static std::deque<Request> waiting;
static bool ended = false;
/** a live pass that runs stops when this is set */
static std::atomic<bool> hurry{false};

static bool read_exact(void * to, size_t bytes) {
    return bytes == 0 || std::fread(to, 1, bytes, stdin) == bytes;
}

static void read_requests() {
    char line[256];
    while (std::fgets(line, sizeof line, stdin)) {
        Request r;
        char mode[8] = {0};
        char lang[8] = {0};
        long long samples = 0;
        long long prompt = 0;
        if (std::sscanf(line, "%lld %7s %7s %lld %lld", &r.id, mode, lang, &samples, &prompt) != 5) break;
        // 30 minutes of sound and a short prompt at most: anything else is a broken stream
        if (samples < 0 || samples > 16000LL * 1800 || prompt < 0 || prompt > 4096) break;
        r.live = std::strcmp(mode, "live") == 0;
        r.lang = lang;
        r.prompt.resize((size_t) prompt);
        if (!read_exact(&r.prompt[0], (size_t) prompt)) break;
        std::vector<int16_t> raw((size_t) samples);
        if (!read_exact(raw.data(), raw.size() * sizeof(int16_t))) break;
        r.pcm.resize(raw.size());
        for (size_t i = 0; i < raw.size(); i++) r.pcm[i] = raw[i] / 32768.0f;
        {
            std::lock_guard<std::mutex> lock(mtx);
            waiting.push_back(std::move(r));
            hurry = true;
        }
        arrived.notify_one();
    }
    {
        std::lock_guard<std::mutex> lock(mtx);
        ended = true;
        hurry = true;
    }
    arrived.notify_one();
}

static std::string json(const std::string & s) {
    std::string out;
    for (unsigned char c : s) {
        if (c == '"' || c == '\\') { out += '\\'; out += (char) c; }
        else if (c < 0x20) { char u[8]; std::snprintf(u, sizeof u, "\\u%04x", c); out += u; }
        else out += (char) c;
    }
    return out;
}

static void fail(long long id, const char * why) {
    std::printf("{\"id\":%lld,\"error\":\"%s\"}\n", id, why);
    std::fflush(stdout);
}

static void answer(whisper_context * ctx, const Request & r, int threads) {
    const auto t0 = std::chrono::steady_clock::now();
    whisper_full_params p = whisper_full_default_params(r.live ? WHISPER_SAMPLING_GREEDY : WHISPER_SAMPLING_BEAM_SEARCH);
    p.print_progress = false;
    p.print_realtime = false;
    p.print_timestamps = false;
    p.no_timestamps = true;
    p.n_threads = threads;
    p.language = r.lang.c_str();
    p.initial_prompt = r.prompt.empty() ? nullptr : r.prompt.c_str();
    p.greedy.best_of = r.live ? 1 : 5;
    p.beam_search.beam_size = 5;
    if (r.live) {
        // the whole 30 s window is encoded even for a short clip: a smaller audio_ctx is faster, but turbo then writes nonsense
        p.single_segment = true;
        p.suppress_nst = true;
        p.temperature_inc = 0.0f;
        // nobody says more than this: a pass that loops ends here
        p.max_tokens = 24 + (int) (r.pcm.size() / 16000) * 10;
        p.abort_callback = [](void *) { return hurry.load(); };
    }
    const int rc = whisper_full(ctx, p, r.pcm.data(), (int) r.pcm.size());
    if (rc != 0) return fail(r.id, r.live && hurry ? "dropped" : "whisper failed");

    std::string text;
    const int n = whisper_full_n_segments(ctx);
    for (int i = 0; i < n; i++) text += whisper_full_get_segment_text(ctx, i);
    const auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t0).count();
    std::printf("{\"id\":%lld,\"text\":\"%s\",\"lang\":\"%s\",\"ms\":%lld}\n", r.id, json(text).c_str(), whisper_lang_str(whisper_full_lang_id(ctx)), (long long) ms);
    std::fflush(stdout);
}

static int run(const std::string & model, int threads) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    whisper_log_set([](ggml_log_level level, const char * text, void *) { if (level == GGML_LOG_LEVEL_ERROR) std::fputs(text, stderr); }, nullptr);
    whisper_context_params cp = whisper_context_default_params();
    cp.use_gpu = true;
    cp.flash_attn = true;
    whisper_context * ctx = whisper_init_from_file_with_params(model.c_str(), cp);
    if (!ctx) {
        std::fputs("cannot load the model\n", stderr);
        return 2;
    }
    std::printf("{\"ready\":true}\n");
    std::fflush(stdout);

    std::thread(read_requests).detach();
    for (;;) {
        Request r;
        {
            std::unique_lock<std::mutex> lock(mtx);
            arrived.wait(lock, [] { return ended || !waiting.empty(); });
            // the other end is gone: nobody reads the answers
            if (ended) break;
            r = std::move(waiting.front());
            waiting.pop_front();
            hurry = !waiting.empty();
        }
        // a newer request makes a waiting live pass pointless
        if (r.live && hurry) fail(r.id, "dropped");
        else answer(ctx, r, threads);
    }
    whisper_free(ctx);
    std::fflush(stdout);
    // the reader may still sit in a read: leave without waiting for it
    std::_Exit(0);
}

#ifdef _WIN32
int wmain(int argc, wchar_t ** argv) {
    // paths come as UTF-8, whatever the code page of the PC (whisper opens them as UTF-8 on Windows)
    std::vector<std::string> args;
    for (int i = 0; i < argc; i++) {
        const int len = WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, nullptr, 0, nullptr, nullptr);
        std::string s((size_t) std::max(len, 1), '\0');
        WideCharToMultiByte(CP_UTF8, 0, argv[i], -1, &s[0], len, nullptr, nullptr);
        s.pop_back();
        args.push_back(s);
    }
#else
int main(int argc, char ** argv) {
    std::vector<std::string> args(argv, argv + argc);
#endif
    if (args.size() < 2) {
        std::fputs("usage: whisper-live <model> [threads]\n", stderr);
        return 1;
    }
    return run(args[1], args.size() > 2 ? std::max(1, std::atoi(args[2].c_str())) : 4);
}
