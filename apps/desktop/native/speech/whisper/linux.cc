// The Linux build only recognizes recordings: it is how this program is tested away from Windows.
#include "audio-input.h"
#include "process.h"
#include <sys/resource.h>
#include <filesystem>
#include <thread>

std::unique_ptr<AudioInput> OpenMicrophone() { return nullptr; }

std::vector<std::string> ProgramArguments(int argc, char** argv) { return {argv + 1, argv + argc}; }

std::string ProgramDirectory() { return std::filesystem::read_symlink("/proc/self/exe").parent_path().string(); }

int PhysicalCores() { return static_cast<int>(std::thread::hardware_concurrency()); }

size_t PeakMemoryMb() {
  rusage usage{};
  getrusage(RUSAGE_SELF, &usage);
  return static_cast<size_t>(usage.ru_maxrss) >> 10;
}

void RaisePriority() {} // needs a privilege here, and only tests run on Linux
