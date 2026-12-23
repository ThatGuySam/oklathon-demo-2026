#include "StarVideo.h"

#include "StarProcess.h"
#include "StarTools.h"

#include <atomic>
#include <chrono>
#include <cstdlib>
#include <vector>

namespace
{
	using Arguments = std::vector<std::string>;

	const Arguments& Encoders(size_t Index)
	{
		static const std::vector<Arguments> List = {
#if defined(__APPLE__)
			{"-c:v", "h264_videotoolbox", "-q:v", "70", "-pix_fmt", "yuv420p"},
#elif defined(_WIN32)
			{"-c:v", "h264_mf", "-rate_control", "quality", "-quality", "80", "-pix_fmt", "nv12"},
#else
			{"-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "20", "-b:v", "0", "-pix_fmt", "yuv420p"},
#endif
			{"-c:v", "mpeg4", "-q:v", "3", "-pix_fmt", "yuv420p"}};
		return List[Index];
	}
	constexpr size_t EncoderCount = 2;

	Arguments RecordArguments(size_t Encoder, int Width, int Height, int Rate, const std::string& Path)
	{
		const std::string Fps = std::to_string(Rate);
		// Apple's encoder refuses a side above 4096. With the other side up to 2304, H.264 stays at a level most players know.
		const std::string Limit = Height > Width ? "scale=w=min(iw\\,2304):h=min(ih\\,4096)" : "scale=w=min(iw\\,4096):h=min(ih\\,2304)";
		Arguments Out = {"-hide_banner", "-loglevel", "warning", "-y", "-f", "rawvideo", "-pix_fmt", "bgra",
			// Set on the input: FFmpeg 9 copies these from the frames and ignores them on the output.
			"-color_primaries", "bt709", "-color_trc", "bt709",
			"-video_size", std::to_string(Width) + "x" + std::to_string(Height), "-framerate", Fps, "-i", "pipe:0", "-an",
			// Pictures within the limit pass through unchanged.
			"-vf", Limit + ":force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709:out_range=tv"};
		const Arguments& Codec = Encoders(Encoder);
		Out.insert(Out.end(), Codec.begin(), Codec.end());
		const Arguments Tail = {"-colorspace", "bt709", "-color_range", "tv", "-r", Fps, "-movflags", "+faststart",
			"-f", "mp4", Path};
		Out.insert(Out.end(), Tail.begin(), Tail.end());
		return Out;
	}

	bool ParseRate(const std::string& Text, StarFrameRate& OutRate)
	{
		const size_t Slash = Text.find('/');
		if (Slash == std::string::npos)
		{
			return false;
		}
		const StarFrameRate Parsed{std::atoi(Text.c_str()), std::atoi(Text.c_str() + Slash + 1)};
		if (Parsed.Numerator <= 0 || Parsed.Denominator <= 0)
		{
			return false;
		}
		OutRate = Parsed.PerSecond() > 60.0 ? StarFrameRate{60, 1} : Parsed.PerSecond() < 10.0 ? StarFrameRate{10, 1} : Parsed;
		return true;
	}
}

struct StarVideoReader::Impl
{
	std::atomic<bool> Stopped{false};
	std::unique_ptr<StarProcess> Child{new StarProcess};
	std::unique_ptr<StarProcess> Next{new StarProcess}; // the next round of a file that FFmpeg cannot loop
	Arguments Decode;
	bool Loops = true;
	bool Started = false;
	bool Waiting = false; // the next round is running already
	bool AnyFrame = false; // since this child started
	std::string Reason;

	bool Fail(const std::string& Text)
	{
		Reason = Text;
		return false;
	}
};

StarVideoReader::StarVideoReader()
	: Self(new Impl)
{
}
StarVideoReader::~StarVideoReader() = default;
void StarVideoReader::Stop() { Self->Stopped = true; }
std::string StarVideoReader::Error() const { return Self->Stopped ? std::string() : Self->Reason; }

bool StarVideoReader::Open(const std::string& Path, StarFrameRate& OutRate)
{
	Impl& S = *Self;
	const std::string Input = "file:" + Path;
	if (!S.Child->Start(StarTool("ffprobe"),
			{"-v", "error", "-protocol_whitelist", "file", "-select_streams", "V:0", "-show_entries",
				"stream=avg_frame_rate,r_frame_rate:format=format_name", "-of", "default=noprint_wrappers=1", Input},
			StarProcess::Pipe::Output))
	{
		return S.Fail(S.Child->Error());
	}
	std::string Text;
	for (;;)
	{
		uint8_t Buffer[4096];
		size_t Bytes = 0;
		const StarProcess::ReadResult Result = S.Child->Read(Buffer, sizeof(Buffer), Bytes);
		if (S.Stopped)
		{
			return false;
		}
		if (Result == StarProcess::ReadResult::End)
		{
			break;
		}
		if (Text.size() < 65536)
		{
			Text.append(reinterpret_cast<const char*>(Buffer), Bytes);
		}
	}
	if (Text.find("frame_rate=") == std::string::npos)
	{
		const std::string Why = S.Child->Error();
		return S.Fail(Why.empty() ? "the file has no video track" : Why);
	}
	// "r_frame_rate=" is also the end of "avg_frame_rate=", so match at the start of a line.
	Text.insert(0, "\n");
	for (const char* Key : {"\navg_frame_rate=", "\nr_frame_rate="})
	{
		const size_t At = Text.find(Key);
		if (At != std::string::npos && ParseRate(Text.substr(At + std::char_traits<char>::length(Key)), OutRate))
		{
			break;
		}
	}
	// FFmpeg can miss the first keyframe when it loops these formats, and then skips pictures or shows none. Read starts them
	// again instead. "mpeg" is .ts, .mts, .m2ts, .mpg and .mpeg, and "asf" is .wmv.
	for (const char* Format : {"\nformat_name=mpeg", "\nformat_name=avi", "\nformat_name=asf"})
	{
		S.Loops = S.Loops && Text.find(Format) == std::string::npos;
	}
	const std::string Size = "w=" + std::to_string(Width) + ":h=" + std::to_string(Height);
	S.Decode = {"-nostdin", "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "file", "-stream_loop",
		S.Loops ? "-1" : "0", "-i", Input, "-map", "0:V:0", "-an", "-sn", "-dn", "-vf",
		"scale=" + Size + ":force_original_aspect_ratio=decrease:flags=bicubic,pad=" + Size
			+ ":x=(ow-iw)/2:y=(oh-ih)/2:color=black,setsar=1,fps=" + std::to_string(OutRate.Numerator) + "/"
			+ std::to_string(OutRate.Denominator),
		"-pix_fmt", "bgra", "-f", "rawvideo", "pipe:1"};
	return true;
}

bool StarVideoReader::Read(uint8_t* To)
{
	Impl& S = *Self;
	size_t Filled = 0;
	std::chrono::steady_clock::time_point Began;
	while (Filled < FrameBytes)
	{
		if (!S.Started)
		{
			if (!S.Waiting && !S.Child->Start(StarTool("ffmpeg"), S.Decode, StarProcess::Pipe::Output))
			{
				return S.Fail(S.Child->Error());
			}
			S.Waiting = false;
			S.Started = true;
			S.AnyFrame = false;
			Filled = 0;
			Began = std::chrono::steady_clock::now();
		}
		size_t Bytes = 0;
		const StarProcess::ReadResult Result = S.Child->Read(To + Filled, FrameBytes - Filled, Bytes);
		if (S.Stopped)
		{
			return false;
		}
		Filled += Bytes;
		if (Result == StarProcess::ReadResult::End)
		{
			if (!S.AnyFrame)
			{
				const std::string Why = S.Child->Error();
				return S.Fail(Why.empty() ? "no video frames could be decoded" : Why);
			}
			std::swap(S.Child, S.Next); // FFmpeg did not loop this file, so go on with the next round.
			S.Started = false;
		}
		else if (!S.AnyFrame && !S.Child->Error().empty() && std::chrono::steady_clock::now() - Began > std::chrono::seconds(5))
		{
			// Every picture is damaged. FFmpeg would loop such a file for ever. A slow disk gives no errors, so it may take longer.
			S.Child->Kill();
			return S.Fail("no video frames could be decoded");
		}
	}
	if (!S.AnyFrame && !S.Loops)
	{
		// The first picture of a large file can take over a second, so the next round starts now and waits with its pipe full.
		S.Waiting = S.Next->Start(StarTool("ffmpeg"), S.Decode, StarProcess::Pipe::Output);
	}
	S.AnyFrame = true;
	return true;
}

struct StarVideoWriter::Impl
{
	std::atomic<bool> Aborted{false};
	StarProcess Child;
	size_t Encoder = 0;
	size_t FrameBytes = 0;
	bool Open = false;
	std::string Reason;
};

StarVideoWriter::StarVideoWriter()
	: Self(new Impl)
{
}
StarVideoWriter::~StarVideoWriter() = default;
std::string StarVideoWriter::Error() const { return Self->Reason; }
std::string StarVideoWriter::Format() const { return Self->Encoder + 1 < EncoderCount ? "H.264" : "MPEG-4 (basic)"; }

void StarVideoWriter::Abort()
{
	Self->Aborted = true;
	Self->Child.Kill();
}

bool StarVideoWriter::Open(const std::string& Path, int Width, int Height, int FramesPerSecond)
{
	Impl& S = *Self;
	S.FrameBytes = size_t(Width) * size_t(Height) * 4;
	const std::string Tool = StarTool("ffmpeg");
	const std::vector<uint8_t> Blank(S.FrameBytes, 0);
	// A driver can list an encoder that cannot run, or stop running one, so each must write two blank frames first.
	for (S.Encoder = 0; S.Encoder < EncoderCount && !S.Aborted; ++S.Encoder)
	{
		const Arguments Record = RecordArguments(S.Encoder, Width, Height, FramesPerSecond, Path);
		const bool Ran = S.Child.Start(Tool, Record, StarProcess::Pipe::Input) && !S.Aborted
			&& S.Child.Write(Blank.data(), Blank.size()) && S.Child.Write(Blank.data(), Blank.size());
		if (S.Child.Finish(20.0) == 0 && Ran && S.Child.Start(Tool, Record, StarProcess::Pipe::Input))
		{
			S.Open = true; // also after Abort, so that Close waits for this program to end
			return !S.Aborted;
		}
		S.Reason = S.Child.Error();
	}
	return false;
}

bool StarVideoWriter::Write(const uint8_t* Pixels)
{
	if (Self->Open && !Self->Aborted && Self->Child.Write(Pixels, Self->FrameBytes))
	{
		return true;
	}
	Self->Reason = Self->Child.Error();
	return false;
}

bool StarVideoWriter::Close(double TimeoutSeconds)
{
	Impl& S = *Self;
	if (!S.Open)
	{
		return false;
	}
	S.Open = false;
	const int Exit = S.Child.Finish(TimeoutSeconds);
	if (Exit == 0 && !S.Aborted)
	{
		return true;
	}
	const std::string Why = S.Child.Error();
	S.Reason = Exit == -1 ? "the encoder did not finish in time" : Why.empty() ? "exit " + std::to_string(Exit) : Why;
	return false;
}
