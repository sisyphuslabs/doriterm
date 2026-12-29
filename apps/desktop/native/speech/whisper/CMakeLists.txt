# speech-whisper and the whisper.cpp libraries it loads (#749). scripts/build-whisper.ts passes WHISPER_SOURCE.
cmake_minimum_required(VERSION 3.21)
project(speech-whisper C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/bin)
set(CMAKE_LIBRARY_OUTPUT_DIRECTORY ${CMAKE_BINARY_DIR}/bin)
set(CMAKE_BUILD_RPATH_USE_ORIGIN ON)
# The C++ runtime goes into each file: a PC without the Visual C++ redistributable has no copy to load.
set(CMAKE_POLICY_DEFAULT_CMP0091 NEW)
set(CMAKE_MSVC_RUNTIME_LIBRARY MultiThreaded)

# One CPU backend per instruction set, picked when the program starts: never the build machine's own set, and never an
# instruction the PC lacks.
set(BUILD_SHARED_LIBS ON)
set(GGML_NATIVE OFF)
set(GGML_BACKEND_DL ON)
set(GGML_CPU_ALL_VARIANTS ON)
set(GGML_OPENMP OFF)
set(CMAKE_POLICY_DEFAULT_CMP0077 NEW) # the options above win over whisper.cpp's defaults
add_subdirectory(${WHISPER_SOURCE} whisper EXCLUDE_FROM_ALL)

add_executable(speech-whisper main.cc decoder.cc recording.cc)
if(WIN32)
  target_sources(speech-whisper PRIVATE microphone-win.cc process-win.cc)
  target_link_libraries(speech-whisper PRIVATE winmm shell32 psapi)
else()
  target_sources(speech-whisper PRIVATE linux.cc)
endif()
if(MSVC)
  target_compile_options(speech-whisper PRIVATE /W4 /WX /utf-8 /EHsc)
else()
  target_compile_options(speech-whisper PRIVATE -Wall -Wextra -Werror)
endif()
target_link_libraries(speech-whisper PRIVATE whisper)
