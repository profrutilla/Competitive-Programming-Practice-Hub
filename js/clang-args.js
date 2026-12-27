// Compiler options and the <bits/stdc++.h> header. The build script and the worker must use exactly the same
// options, because Clang refuses a precompiled header that was made with different ones.
export const STDS = ['c++17', 'c++20', 'c++23'];
const BASE = ['-O2', '-w', '-fexceptions', '-fignore-exceptions', '-DONLINE_JUDGE',
  '-D_WASI_EMULATED_PROCESS_CLOCKS', '-D_WASI_EMULATED_SIGNAL', '-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_FAST', '-Iinc',
  // Removed from C++17, but GCC still has them, and older solutions use them.
  '-D_LIBCPP_ENABLE_CXX17_REMOVED_RANDOM_SHUFFLE', '-D_LIBCPP_ENABLE_CXX17_REMOVED_UNARY_BINARY_FUNCTION',
  '-D_LIBCPP_ENABLE_CXX17_REMOVED_BINDERS', '-D_LIBCPP_ENABLE_CXX20_REMOVED_BINDER_TYPEDEFS'];

export const pchName = (std) => `${std.replaceAll('+', 'p')}.pch`;
export const pchArgs = (std) => ['clang++', `-std=gnu${std.slice(1)}`, ...BASE, '-Xclang', '-fno-pch-timestamp',
  '-x', 'c++-header', 'inc/bits/stdc++.h', '-o', 'std.pch'];

// The bundled C++ library has no exception support, so a throw ends the program with a message.
export const SUPPORT = `#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <typeinfo>
extern "C" void* __cxa_allocate_exception(size_t n) { void* p = malloc(n); if (!p) abort(); return p; }
extern "C" void __cxa_free_exception(void* p) { free(p); }
extern "C" [[noreturn]] void __cxa_throw(void*, std::type_info* t, void (*)(void*)) {
  fflush(stdout);
  if (strstr(t->name(), "bad_alloc")) fputs("The program ran out of memory (bad_alloc).", stderr);
  else fprintf(stderr, "An exception was thrown (%s). The compiler in the browser cannot run catch blocks.", t->name());
  abort();
}
extern "C" [[noreturn]] void __cxa_rethrow() { abort(); }
`;
export const supportArgs = ['clang++', '-std=gnu++23', '-O2', '-w', '-c', 'support.cpp', '-o', 'support.o'];

const STACK_MB = 256; // as on Codeforces
// Clang tries to work out big global arrays of pairs or structs while compiling, which can take minutes. With few steps
// allowed it gives up early and lets the program do it. Code that needs a constant gets Clang's own limit, and then
// a last one that still ends within the compile time: about what GCC manages.
export const STEPS = [20_000, 1_048_576, 4_000_000];
const HIT_LIMIT = /maximum step limit/;
// Clang does not always name the limit: "const int N = f(); int a[N];" is then an array of variable length.
const NOT_CONSTANT = /constant (expression|initializer|size)|variable length array|variably modified|variable-sized|dynamic size/;
const MAY_COMPUTE = /\bconst(expr|eval)\b|\[[&=]?\]/; // without a constexpr function or a lambda nothing takes many steps
export const needsSteps = (level, code, errors) => HIT_LIMIT.test(errors) || (level === 0 && MAY_COMPUTE.test(code) && NOT_CONSTANT.test(errors));

// Clang refuses a few things that GCC only warns about, such as vector<int>{n / 2} with a long long n.
const LIKE_GCC = ['-Wno-c++11-narrowing', '-Wno-register', '-Wno-reserved-user-defined-literal', '-Wno-parentheses'];
/** One source file to one object file. */
export const objectArgs = (std, source, { steps = STEPS[0], pch = true } = {}) => ['clang++', `-std=gnu${std.slice(1)}`, ...BASE, ...LIKE_GCC,
  '-Xclang', '-fno-pch-timestamp', ...(pch ? ['-include-pch', 'std.pch'] : ['-D_LIBCPP_REMOVE_TRANSITIVE_INCLUDES']), `-fconstexpr-steps=${steps}`, '-c', source, '-o', `${source}.o`];
/** The object files to main.wasm. */
export function linkArgs(memoryLimitMb, sources) {
  const max = Math.min(4096 - 1 / 16, STACK_MB + memoryLimitMb + 32) * 1024 * 1024;
  return ['clang++', ...sources.map((s) => `${s}.o`), 'support.o', '-o', 'main.wasm', `-Wl,-z,stack-size=${STACK_MB * 1024 * 1024}`, '-Wl,--stack-first', `-Wl,--max-memory=${max}`,
    '-lwasi-emulated-process-clocks', '-lwasi-emulated-signal', '-lc-printscan-long-double'];
}

const HEADERS = `algorithm any array atomic barrier bit bitset cassert cctype cerrno cfenv cfloat charconv chrono cinttypes climits
  clocale cmath codecvt compare complex concepts condition_variable csignal cstdarg cstddef cstdint cstdio cstdlib cstring ctime cuchar cwchar
  cwctype deque exception expected filesystem format forward_list fstream functional future initializer_list iomanip ios iosfwd iostream istream
  iterator latch limits list locale map memory memory_resource mutex new numbers numeric optional ostream print queue random
  ranges ratio regex scoped_allocator semaphore set shared_mutex source_location span sstream stack stdexcept streambuf string
  string_view system_error thread tuple type_traits typeindex typeinfo unordered_map unordered_set utility valarray variant
  vector version`.split(/\s+/);

export const BITS = `#pragma once
${HEADERS.map((h) => `#if __has_include(<${h}>)\n#include <${h}>\n#endif`).join('\n')}
// GCC extras that contest code often uses.
namespace std {
template <class T> constexpr T __gcd(T a, T b) { while (b) { T t = a % b; a = b; b = t; } return a; }
constexpr int __lg(int n) { return 31 - __builtin_clz(n); }
constexpr int __lg(unsigned n) { return 31 - __builtin_clz(n); }
constexpr int __lg(long n) { return 31 - __builtin_clzl(n); }
constexpr int __lg(unsigned long n) { return 31 - __builtin_clzl(n); }
constexpr int __lg(long long n) { return 63 - __builtin_clzll(n); }
constexpr int __lg(unsigned long long n) { return 63 - __builtin_clzll(n); }
constexpr __int128 abs(__int128 n) { return n < 0 ? -n : n; }
}
`;
export const INC = { bits: { 'stdc++.h': BITS } };
