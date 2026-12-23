// Where the bundled helper programs are. The app and the native test each define these functions once.
#pragma once

#include <string>

/** Full UTF-8 path of "ffmpeg" or "ffprobe" inside this copy of the app. Never searches PATH or Homebrew. Any thread. */
std::string StarTool(const char* Name);

/**
 * Empty when both programs start, otherwise what to tell the person. The system can also refuse a program that is there.
 * Runs each program once, so ask only after something failed, and never on the game thread.
 */
std::string StarToolsProblem();
