// One helper program with exactly one data pipe. Standard C++ only, so it builds and is tested without Unreal.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

/**
 * Text is UTF-8. The thread that calls Start owns the object; only Kill may be called from another thread.
 * Arguments reach the program unchanged: no shell sees them.
 */
class StarProcess
{
public:
	enum class Pipe
	{
		Output, // Read() what the program prints
		Input	// Write() what the program reads
	};
	enum class ReadResult
	{
		Data,
		Nothing, // no bytes within 50 ms; ask again
		End		 // the program closed its output
	};

	StarProcess();
	~StarProcess(); // kills a running program and waits for it
	StarProcess(const StarProcess&) = delete;
	StarProcess& operator=(const StarProcess&) = delete;

	/** Program is a full path. A second Start kills the first program. */
	bool Start(const std::string& Program, const std::vector<std::string>& Arguments, Pipe Data);
	/** Returns within about 50 ms. */
	ReadResult Read(uint8_t* To, size_t Capacity, size_t& OutBytes);
	/** Blocks until every byte is accepted. False when the program has gone or was killed. */
	bool Write(const uint8_t* From, size_t Size);
	/** Closes the pipe and waits. Returns the exit code, or -1 after killing a program that did not finish in time. */
	int Finish(double TimeoutSeconds);
	/** Any thread. Unblocks Write and Finish. */
	void Kill();
	/** Why Start failed, or the last line the program wrote to stderr. */
	std::string Error() const;

private:
	struct Impl;
	std::unique_ptr<Impl> Self;
};
