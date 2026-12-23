// Proves the engine-free code against the FFmpeg we ship.
// Usage: StarNativeTest TOOL_FOLDER WORK_FOLDER [CAMERAS]
// CAMERAS is how many working cameras must be found. The fake camera run on Linux passes it (see CMakeLists.txt).
#include "StarCameraSource.h"
#include "StarProcess.h"
#include "StarTools.h"
#include "StarVideo.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <thread>

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

static fs::path ToolFolder;
static int Failures = 0;

std::string StarTool(const char* Name)
{
#if defined(_WIN32)
	return (ToolFolder / (std::string(Name) + ".exe")).u8string();
#else
	return (ToolFolder / Name).string();
#endif
}

static void Expect(bool Ok, const char* What, const std::string& Detail = std::string())
{
	std::printf("%s  %s%s%s\n", Ok ? "PASS" : "FAIL", What, Detail.empty() ? "" : ": ", Detail.c_str());
	std::fflush(stdout);
	Failures += Ok ? 0 : 1;
}
static double Since(Clock::time_point Start) { return std::chrono::duration<double>(Clock::now() - Start).count(); }
static std::string Seconds(double Value) { char Text[32]; std::snprintf(Text, sizeof(Text), "%.2f s", Value); return Text; }

static int OpenHandles()
{
#if defined(__linux__)
	int Count = 0;
	for (const auto& Entry : fs::directory_iterator("/proc/self/fd")) { (void)Entry; ++Count; }
	return Count;
#elif defined(__APPLE__)
	int Count = 0;
	for (const auto& Entry : fs::directory_iterator("/dev/fd")) { (void)Entry; ++Count; }
	return Count;
#else
	return 0;
#endif
}

// Frame N shows N as eight big black or white columns, in the top half only. That also proves orientation.
static std::vector<uint8_t> Numbered(int Number, int Width, int Height)
{
	std::vector<uint8_t> Pixels(size_t(Width) * Height * 4, 0);
	for (int Y = 0; Y < Height / 2; ++Y)
	{
		for (int X = 0; X < Width; ++X)
		{
			if (Number >> (X * 8 / Width) & 1) { std::memset(&Pixels[(size_t(Y) * Width + X) * 4], 255, 4); }
		}
	}
	return Pixels;
}
static int NumberOf(const std::vector<uint8_t>& Pixels, int Width, int Height)
{
	int Number = 0;
	for (int Bit = 0; Bit < 8; ++Bit)
	{
		const size_t X = size_t(Width) * (2 * Bit + 1) / 16;
		Number |= (Pixels[(size_t(Height / 4) * Width + X) * 4 + 1] > 128) << Bit;
		if (Pixels[(size_t(Height * 3 / 4) * Width + X) * 4 + 1] > 128) { return -1; } // upside down
	}
	return Number;
}

static void WriteAndReadBack(const std::string& Path)
{
	constexpr int Frames = 90;
	StarVideoWriter Writer;
	Clock::time_point Start = Clock::now();
	const bool Opened = Writer.Open(Path, 1280, 720, 30);
	Expect(Opened, "writer opens and picks an encoder", Writer.Format() + " in " + Seconds(Since(Start)) + " " + Writer.Error());
	bool Ok = Opened;
	for (int Frame = 0; Frame < Frames && Ok; ++Frame) { Ok = Writer.Write(Numbered(Frame, 1280, 720).data()); }

	// A decoder that starts during a recording must not keep the encoder waiting.
	StarVideoReader Other;
	StarFrameRate Rate;
	Other.Open(Path + ".missing", Rate);
	StarProcess Sleeper;
	Sleeper.Start(StarTool("ffmpeg"), {"-hide_banner", "-f", "rawvideo", "-video_size", "16x16", "-i", "pipe:0", "-f", "rawvideo", "pipe:1"}, StarProcess::Pipe::Input);
	Start = Clock::now();
	Ok = Ok && Writer.Close(30.0);
	Expect(Ok, "writer finishes while another child runs", Seconds(Since(Start)) + " " + Writer.Error());

	StarProcess Probe;
	Probe.Start(StarTool("ffprobe"), {"-v", "error", "-show_entries", "stream=codec_name,width,height,nb_frames,color_range,color_space,color_transfer,color_primaries", "-of", "csv=p=0", Path}, StarProcess::Pipe::Output);
	std::string Text;
	uint8_t Buffer[512];
	size_t Bytes = 0;
	while (Probe.Read(Buffer, sizeof(Buffer), Bytes) != StarProcess::ReadResult::End) { Text.append(reinterpret_cast<char*>(Buffer), Bytes); }
	while (!Text.empty() && Text.back() <= ' ') { Text.pop_back(); }
	Expect(Probe.Finish(5.0) == 0 && Text.find("1280,720") != std::string::npos && Text.find(",90") != std::string::npos, "file has 90 frames", Text);
	if (Writer.Format() == "H.264") { Expect(Text.find("tv,bt709,bt709,bt709") != std::string::npos, "all four colour tags are set"); }

	StarVideoReader Reader;
	Expect(Reader.Open(Path, Rate) && Rate.PerSecond() == 30.0, "reader finds the frame rate", Reader.Error());
	std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
	int Wrong = 0;
	int Count = 0;
	Start = Clock::now();
	for (; Count < Frames * 5 / 2 && Reader.Read(Pixels.data()); ++Count)
	{
		Wrong += NumberOf(Pixels, StarVideoReader::Width, StarVideoReader::Height) != Count % Frames;
	}
	const double Took = Since(Start);
	char Speed[96];
	std::snprintf(Speed, sizeof(Speed), "%d frames, %d wrong, %.0f fps, %.0f MB/s", Count, Wrong, Count / Took, Count * 8.2944 / Took);
	Expect(Count == Frames * 5 / 2 && Wrong == 0, "every frame arrives once, in order, through two loops", Speed);
}

// loop.m2ts holds the numbers 0 to 29 with one keyframe and B-frames. FFmpeg cannot loop such a file by itself.
// Made with: ffmpeg -f rawvideo -pix_fmt bgra -video_size 320x180 -framerate 30 -i NUMBERED -pix_fmt yuv420p -c:v libx264 -crf 30 -g 30 loop.m2ts
static void LoopTransportStream(const std::string& Path)
{
	constexpr int Frames = 30;
	StarVideoReader Reader;
	StarFrameRate Rate;
	std::atomic<bool> Done{false};
	std::thread Stopper([&Reader, &Done] { for (int Wait = 0; Wait < 100 && !Done; ++Wait) { std::this_thread::sleep_for(std::chrono::milliseconds(100)); } Reader.Stop(); });
	std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
	int Wrong = 0;
	int Count = 0;
	Reader.Open(Path, Rate);
	for (; Count < Frames * 5 / 2 && Reader.Read(Pixels.data()); ++Count)
	{
		Wrong += NumberOf(Pixels, StarVideoReader::Width, StarVideoReader::Height) != Count % Frames;
	}
	const std::string Why = Reader.Error();
	Done = true;
	Stopper.join();
	Expect(Count == Frames * 5 / 2 && Wrong == 0, "a camcorder file loops from its first frame", std::to_string(Count) + " frames, " + std::to_string(Wrong) + " wrong " + Why);
}

#if !defined(_WIN32)
// Graphics drivers can stop offering H.264 during a session. The next recording must still work.
static void RefusedEncoder(const fs::path& Work)
{
	const fs::path Real = ToolFolder;
	ToolFolder = Work / "standin";
	fs::create_directories(ToolFolder);
	fs::remove(ToolFolder / "refuse");
	std::ofstream(ToolFolder / "ffmpeg") << "#!/bin/sh\ncase \"$*\" in *h264_*) [ -e \"" << (ToolFolder / "refuse").string()
		<< "\" ] && { echo 'no H.264 today' >&2; exit 171; };; esac\nexec \"" << (Real / "ffmpeg").string() << "\" \"$@\"\n";
	fs::permissions(ToolFolder / "ffmpeg", fs::perms::owner_all);
	std::string Formats;
	bool Ok = true;
	for (int Recording = 0; Recording < 3; ++Recording)
	{
		if (Recording == 1) { std::ofstream(ToolFolder / "refuse") << "1"; }
		StarVideoWriter Writer;
		Ok = Ok && Writer.Open((Work / "refused.mp4").u8string(), 1280, 720, 30);
		for (int Frame = 0; Frame < 10 && Ok; ++Frame) { Ok = Writer.Write(Numbered(Frame, 1280, 720).data()); }
		Ok = Ok && Writer.Close(30.0);
		Formats += Writer.Format() + ", ";
		Ok = Ok && (Recording == 0 || Writer.Format() == "MPEG-4 (basic)");
	}
	Expect(Ok, "recordings go on when H.264 stops working", Formats);
	ToolFolder = Real;
}
#endif

#if !defined(__APPLE__)
// Uses only what the app uses: open the first camera, then step to the next until the first comes round again.
static void Cameras(int Expected)
{
	StarCameraSource Camera;
	std::string First;
	std::string Id;
	int Working = 0;
	for (int Step = 0; Step < 20; ++Step)
	{
		const Clock::time_point Began = Clock::now();
		Camera.Open(Id, Step > 0);
		const double Asked = Since(Began);
		StarCameraFrame Frame;
		int Frames = 0;
		while (Since(Began) < 8.0 && Frames < 20 && Camera.Poll() != StarCameraSource::State::Failed)
		{
			Frames += Camera.TakeFrame(Frame) ? 1 : 0;
			std::this_thread::sleep_for(std::chrono::milliseconds(5));
		}
		const StarCameraDevice Device = Camera.Device();
		if (Device.Id.empty() || Device.Id == First) { break; }
		Working += Frames >= 19 ? 1 : 0;
		std::printf("INFO  %s [%s]: %d frames in %.2f s, Open took %.4f s, error \"%s\"\n", Device.Id.c_str(), Device.Name.c_str(), Frames, Since(Began), Asked, Camera.Error().c_str());
		First = First.empty() ? Device.Id : First;
		Id = Device.Id;
	}
	Expect(Working >= Expected, "cameras found and showing pictures", std::to_string(Working) + " " + Camera.Error());
	if (Expected == 0) { return; }

	// The fake camera library then pretends that ended programs never end, as with a stuck driver.
	{
		StarCameraSource Stuck;
		Stuck.Open(First, false);
		while (Stuck.Poll() == StarCameraSource::State::Starting) { std::this_thread::sleep_for(std::chrono::milliseconds(5)); }
		std::ofstream("fake-stuck") << "1";
		const Clock::time_point Closing = Clock::now();
		Stuck.Close();
		const double Closed = Since(Closing);
		Stuck.Open(First, false);
		Expect(Since(Closing) < 0.05, "a stuck camera does not hold up Close or Open", Seconds(Closed));
	}
	Clock::time_point Leaving;
	{
		StarCameraSource Stuck;
		Stuck.Open(First, false);
		std::this_thread::sleep_for(std::chrono::milliseconds(500));
		Leaving = Clock::now();
	}
	Expect(Since(Leaving) < 3.5, "a stuck camera delays exit by at most 3 s", Seconds(Since(Leaving)));
	fs::remove("fake-stuck");
}
#endif

int main(int Argc, char** Argv)
{
	if (Argc < 3) { return 2; }
	ToolFolder = fs::absolute(Argv[1]);
	const fs::path Work = fs::absolute(Argv[2]);
	fs::create_directories(Work);

#if !defined(__APPLE__)
	if (Argc > 3)
	{
		Cameras(std::atoi(Argv[3]));
		std::printf("%s\n", Failures == 0 ? "ALL PASSED" : "FAILED");
		return Failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
	}
#endif
	WriteAndReadBack((Work / fs::u8path(u8"gala \u00fcn\u00ef (1) & 50% 'x'.mp4")).u8string());

	LoopTransportStream((Work / "loop.m2ts").u8string());

	const int Before = OpenHandles();
	const Clock::time_point Start = Clock::now();
	for (int Round = 0; Round < 40; ++Round)
	{
		StarVideoReader Reader;
		StarFrameRate Rate;
		std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
		std::thread Stopper([&Reader, Round] { std::this_thread::sleep_for(std::chrono::milliseconds(Round * 5)); Reader.Stop(); });
		Reader.Open((Work / fs::u8path(u8"gala \u00fcn\u00ef (1) & 50% 'x'.mp4")).u8string(), Rate);
		while (Reader.Read(Pixels.data())) {}
		Stopper.join();
	}
	Expect(OpenHandles() == Before, "40 stops at random moments leak nothing", Seconds(Since(Start)));

	{
		std::ofstream(Work / "broken.mp4") << "this is not a video";
		StarVideoReader Reader;
		StarFrameRate Rate;
		Expect(!Reader.Open((Work / "broken.mp4").u8string(), Rate) && !Reader.Error().empty(), "a broken file gives a reason", Reader.Error());
	}
	{
		std::ifstream Good(Work / fs::u8path(u8"gala \u00fcn\u00ef (1) & 50% 'x'.mp4"), std::ios::binary);
		std::string Bytes{std::istreambuf_iterator<char>(Good), std::istreambuf_iterator<char>()};
		for (size_t At = Bytes.find("mdat") + 4; At < Bytes.size(); ++At) { Bytes[At] = char(uint32_t(At) * 2654435761u >> 24); }
		std::ofstream(Work / "ruined.mp4", std::ios::binary) << Bytes;
		StarVideoReader Reader;
		StarFrameRate Rate;
		std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
		const Clock::time_point Began = Clock::now();
		const bool Refused = Reader.Open((Work / "ruined.mp4").u8string(), Rate) && !Reader.Read(Pixels.data());
		Expect(Refused && !Reader.Error().empty(), "a file with ruined pictures gives a reason", Reader.Error() + " after " + Seconds(Since(Began)));
	}
	{
		StarProcess Child;
		Child.Start(StarTool("ffmpeg"), {"-hide_banner", "-nosuchoption"}, StarProcess::Pipe::Input);
		const std::vector<uint8_t> Lots(8 << 20);
		Expect(!Child.Write(Lots.data(), Lots.size()) && Child.Finish(5.0) > 0, "writing to a program that quit is an error, not a crash", Child.Error());
	}
	{
		StarProcess Child;
		Expect(!Child.Start(StarTool("missing"), {}, StarProcess::Pipe::Output) && !Child.Error().empty(), "a missing program gives a reason", Child.Error());
	}
	{
		StarVideoWriter Writer;
		Writer.Open((Work / "aborted.mp4").u8string(), 1280, 720, 30);
		std::thread Aborter([&Writer] { std::this_thread::sleep_for(std::chrono::milliseconds(200)); Writer.Abort(); });
		const Clock::time_point Began = Clock::now();
		const std::vector<uint8_t> Frame = Numbered(1, 1280, 720);
		while (Writer.Write(Frame.data())) {}
		Aborter.join();
		Expect(!Writer.Close(5.0) && Since(Began) < 2.0, "abort from another thread ends a recording", Seconds(Since(Began)));
	}
#if !defined(_WIN32)
	RefusedEncoder(Work);
#endif
	{
		StarVideoWriter Writer;
		std::thread Aborter([&Writer] { std::this_thread::sleep_for(std::chrono::milliseconds(40)); Writer.Abort(); });
		const Clock::time_point Began = Clock::now();
		const bool Opened = Writer.Open((Work / "cancelled.mp4").u8string(), 1280, 720, 30);
		Aborter.join();
		Expect(!Opened && Since(Began) < 1.0, "abort while the encoder is starting", Seconds(Since(Began)));
	}
#if !defined(__APPLE__)
	Cameras(0);
#endif
	std::printf("%s\n", Failures == 0 ? "ALL PASSED" : "FAILED");
	return Failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
