// Reading and writing video files. Desktop uses the bundled FFmpeg, iOS uses Apple's frameworks.
// Every frame here is tightly packed 8-bit BGRA, sRGB, top row first. The fourth byte is ignored.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>

struct StarFrameRate
{
	int Numerator = 30;
	int Denominator = 1;
	double PerSecond() const { return double(Numerator) / double(Denominator); }
};

/** Decodes one file for ever, fitted to 1920x1080 with black bars. One worker thread; only Stop is for any thread. */
class StarVideoReader
{
public:
	static constexpr int Width = 1920;
	static constexpr int Height = 1080;
	static constexpr size_t FrameBytes = size_t(Width) * Height * 4;

	StarVideoReader();
	~StarVideoReader();
	StarVideoReader(const StarVideoReader&) = delete;
	StarVideoReader& operator=(const StarVideoReader&) = delete;

	/** Reads the frame rate, limited to 10..60, and starts decoding. */
	bool Open(const std::string& Path, StarFrameRate& OutRate);
	/** Fills To with the next frame at that rate. After the last frame comes the first. False when stopped or failed. */
	bool Read(uint8_t* To);
	/** Any thread. Open and Read return false within about 50 ms. */
	void Stop();
	/** Empty after Stop, otherwise a short reason. */
	std::string Error() const;

private:
	struct Impl;
	std::unique_ptr<Impl> Self;
};

/** Writes one silent MP4 at a constant frame rate. One worker thread; only Abort is for any thread. */
class StarVideoWriter
{
public:
	StarVideoWriter();
	~StarVideoWriter(); // aborts if Close was not called
	StarVideoWriter(const StarVideoWriter&) = delete;
	StarVideoWriter& operator=(const StarVideoWriter&) = delete;

	/** Width and height are even. Proves the encoder with two blank frames first, which takes 0.2 to 0.9 s. */
	bool Open(const std::string& Path, int Width, int Height, int FramesPerSecond);
	/** One frame of Width x Height x 4 bytes. Blocks while the encoder is busy. */
	bool Write(const uint8_t* Pixels);
	/** Completes the file. False means the caller must delete it. */
	bool Close(double TimeoutSeconds);
	/** Any thread. Unblocks the calls above, which then return false. */
	void Abort();
	/** "H.264", or "MPEG-4 (basic)" when H.264 does not work right now. */
	std::string Format() const;
	/** Why a call failed. After a fallback to MPEG-4, why H.264 was refused. */
	std::string Error() const;

private:
	struct Impl;
	std::unique_ptr<Impl> Self;
};
