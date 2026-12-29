// What speech-whisper asks the operating system about itself.
#pragma once
#include <cstddef>
#include <string>
#include <vector>

/** The arguments after the program's name, in UTF-8: a Windows profile folder can have a Korean name. */
std::vector<std::string> ProgramArguments(int argc, char** argv);
/** The folder this program runs from, in UTF-8. */
std::string ProgramDirectory();
size_t PeakMemoryMb();
/** Work in the background must not hold up a person who waits for words: one delayed thread stops all the others. */
void RaisePriority();
/** Two threads on one core slow each other down in this arithmetic. */
int PhysicalCores();
