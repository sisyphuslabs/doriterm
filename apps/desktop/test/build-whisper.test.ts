import { describe, expect, test } from "bun:test";
import {
  configureArguments,
  withDraft,
  withDraftDeclared,
  withLastingThreads,
  withPromptStop,
  withWindowsArm,
} from "../scripts/build-whisper.ts";

const paths = { project: "C:\\app\\whisper", source: "C:\\app\\source", build: "C:\\app\\build" };
const refusal = '            message(FATAL_ERROR "Unsupported ARM target OS: ${CMAKE_SYSTEM_NAME}")';

describe("the speech-whisper build (#749)", () => {
  test("arm64 gets CPU backends from plain armv8 up, in place of ggml's refusal", () => {
    const cmake = withWindowsArm(`before\n${refusal}\nafter`);
    expect(cmake).not.toContain("FATAL_ERROR");
    expect(cmake).toStartWith("before\n            ggml_add_cpu_backend_variant(armv8.0_1)\n");
    expect(cmake).toEndWith("MATMUL_INT8)\nafter");
  });

  test("a whisper.cpp whose list moved fails the build instead of dropping arm64", () => {
    expect(() => withWindowsArm("before\nafter")).toThrow("arm64");
  });

  test("the threads that compute outlive a word, and a whisper.cpp that starts them elsewhere fails the build", () => {
    const compute = "            fn_set_n_threads(backend, n_threads);\n        }\n    }\n";
    const whisper = withLastingThreads(`before\n${compute}after`);
    expect(whisper).toStartWith("before\n            fn_set_n_threads(backend, n_threads);\n        }\n");
    expect(whisper).toContain("static thread_local ggml_threadpool * pool");
    expect(whisper).toEndWith("        }\n    }\nafter");
    expect(() => withLastingThreads("before\nafter")).toThrow("threads");
  });

  test("a whisper.cpp that listens, writes words or declares them elsewhere fails the build", () => {
    for (const patch of [withPromptStop, withDraft, withDraftDeclared])
      expect(() => patch("before\nafter")).toThrow("whisper.cpp");
  });

  test("arm64 builds with clang and x64 with MSVC, and CMake gets the source with forward slashes", () => {
    const arm64 = configureArguments(paths, "arm64");
    expect(arm64).toContain("-DCMAKE_CXX_COMPILER=clang++");
    expect(arm64).toContain("-DCMAKE_C_COMPILER_TARGET=aarch64-pc-windows-msvc");
    const x64 = configureArguments(paths, "x64");
    expect(x64).toContain("-DCMAKE_CXX_COMPILER=cl");
    expect(x64).toContain("-DWHISPER_SOURCE=C:/app/source");
  });
});
