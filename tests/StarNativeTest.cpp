// Proves the engine-free code against the FFmpeg we ship.
// Usage: StarNativeTest TOOL_FOLDER WORK_FOLDER [CAMERAS]
// CAMERAS is how many working cameras must be found. The fake camera run on Linux passes it (see CMakeLists.txt).
// The tests also start this program as their helper: StarNativeTest child MODE ... (see PlayChild).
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
#include <random>
#include <thread>

#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <shellapi.h>
#else
#include <csignal>
#include <fcntl.h>
#include <unistd.h>
#endif

namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;

static fs::path ToolFolder;
static std::string ThisProgram;
static int Failures = 0;

std::string StarTool(const char* Name)
{
#if defined(_WIN32)
	return (ToolFolder / (std::string(Name) + ".exe")).u8string();
#else
	return (ToolFolder / Name).string();
#endif
}

/** The tests around it show whether FFmpeg works. */
std::string StarToolsProblem()
{
	return std::string();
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
	DWORD Count = 0;
	::GetProcessHandleCount(::GetCurrentProcess(), &Count);
	return int(Count);
#endif
}

// Windows opens and closes a few handles of its own at any time. A real leak shows once per round, and there are 40.
static bool NoLeak(int Before)
{
#if defined(_WIN32)
	return OpenHandles() < Before + 10;
#else
	return OpenHandles() == Before;
#endif
}

// The arguments as UTF-8. On Windows main gets them in an old code page, and FFmpeg also asks CommandLineToArgvW.
static std::vector<std::string> OwnArguments(int Argc, char** Argv)
{
#if defined(_WIN32)
	(void)Argv;
	std::vector<std::string> Out;
	wchar_t** const Wide = ::CommandLineToArgvW(::GetCommandLineW(), &Argc);
	for (int Index = 0; Index < Argc; ++Index) { Out.push_back(fs::path(Wide[Index]).u8string()); }
	::LocalFree(Wide);
	return Out;
#else
	return std::vector<std::string>(Argv, Argv + Argc);
#endif
}

static unsigned long OwnNumber()
{
#if defined(_WIN32)
	return ::GetCurrentProcessId();
#else
	return static_cast<unsigned long>(::getpid());
#endif
}

// Watches a program that somebody else started. Windows reuses numbers quickly, so it keeps a handle from the start.
class Watched
{
public:
#if defined(_WIN32)
	explicit Watched(unsigned long Number) : Handle(::OpenProcess(SYNCHRONIZE, 0, Number)) {}
	~Watched() { if (Handle) { ::CloseHandle(Handle); } }
	bool Runs() const { return Handle && ::WaitForSingleObject(Handle, 0) == WAIT_TIMEOUT; }
#else
	explicit Watched(unsigned long Number) : Handle(static_cast<pid_t>(Number)) {}
	bool Runs() const { return Handle > 0 && ::kill(Handle, 0) == 0; }
#endif
	Watched(const Watched&) = delete;
	Watched& operator=(const Watched&) = delete;

private:
#if defined(_WIN32)
	HANDLE Handle;
#else
	pid_t Handle;
#endif
};

// Everything the program prints. OutEnded is false when it still had not closed its output at the limit.
static std::string ReadAll(StarProcess& Child, double Limit, bool& OutEnded)
{
	std::string Text;
	const Clock::time_point Start = Clock::now();
	for (OutEnded = false; !OutEnded && Since(Start) < Limit;)
	{
		uint8_t Buffer[4096];
		size_t Bytes = 0;
		OutEnded = Child.Read(Buffer, sizeof(Buffer), Bytes) == StarProcess::ReadResult::End;
		Text.append(reinterpret_cast<char*>(Buffer), Bytes);
	}
	return Text;
}

// "h264,1280,720,tv,bt709,bt709,bt709,90": the codec, the size, the four colour tags and the number of frames.
static std::string Describe(const std::string& Path)
{
	StarProcess Probe;
	Probe.Start(StarTool("ffprobe"), {"-v", "error", "-show_entries", "stream=codec_name,width,height,nb_frames,color_range,color_space,color_transfer,color_primaries", "-of", "csv=p=0", Path}, StarProcess::Pipe::Output);
	bool Ended = false;
	std::string Text = ReadAll(Probe, 30.0, Ended);
	while (!Text.empty() && Text.back() <= ' ') { Text.pop_back(); }
	return Ended && Probe.Finish(5.0) == 0 ? Text : std::string();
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
		Number |= Pixels[(size_t(Height / 4) * Width + X) * 4 + 1] > 128 ? 1 << Bit : 0;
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

	const std::string Text = Describe(Path);
	Expect(Text.find("1280,720") != std::string::npos && Text.find(",90") != std::string::npos, "file has 90 frames", Text);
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

// Two seconds of pictures. Where it takes longer than that, the app has to leave pictures out.
static void RecordWindow(const std::string& Path, int Width, int Height, const char* Expected, const char* What)
{
	constexpr int Frames = 60;
	const std::vector<uint8_t> Frame = Numbered(5, Width, Height);
	StarVideoWriter Writer;
	bool Ok = Writer.Open(Path, Width, Height, 30);
	const Clock::time_point Start = Clock::now();
	for (int Count = 0; Count < Frames && Ok; ++Count) { Ok = Writer.Write(Frame.data()); }
	Ok = Ok && Writer.Close(60.0);
	const double Took = Since(Start);
	const std::string Text = Describe(Path);
	Expect(Ok && Text.find(Expected) != std::string::npos, What, Text + " in " + Seconds(Took) + " " + Writer.Error());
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
// FFmpeg can need more than a second to show the first picture of a large file. The loop must not wait for that.
static void SlowStart(const fs::path& Work)
{
	const fs::path Real = ToolFolder;
	ToolFolder = Work / "slow";
	fs::create_directories(ToolFolder);
	for (const char* Name : {"ffmpeg", "ffprobe"})
	{
		std::ofstream(ToolFolder / Name) << "#!/bin/sh\nsleep 0.5\nexec \"" << (Real / Name).string() << "\" \"$@\"\n";
		fs::permissions(ToolFolder / Name, fs::perms::owner_all);
	}
	StarVideoReader Reader;
	StarFrameRate Rate;
	std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
	bool Ok = Reader.Open((Work / "loop.m2ts").u8string(), Rate);
	double Longest = 0.0;
	for (int Count = 0; Count < 75 && Ok; ++Count)
	{
		const Clock::time_point Start = Clock::now();
		Ok = Reader.Read(Pixels.data()) && NumberOf(Pixels, StarVideoReader::Width, StarVideoReader::Height) == Count % 30;
		Longest = Count > 0 && Since(Start) > Longest ? Since(Start) : Longest;
		std::this_thread::sleep_for(std::chrono::milliseconds(33)); // as the app plays it
	}
	Expect(Ok && Longest < 0.3, "the loop does not wait for a slow start", "longest wait " + Seconds(Longest) + " " + Reader.Error());
	ToolFolder = Real;
}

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

static bool StartChild(StarProcess& Child, StarProcess::Pipe Data, std::vector<std::string> Arguments)
{
	Arguments.insert(Arguments.begin(), "child");
	return Child.Start(ThisProgram, Arguments, Data);
}

// The helper programs of the tests below. Arguments[2] is the mode.
static int PlayChild(const std::vector<std::string>& Arguments)
{
#if defined(_WIN32)
	::_setmode(0, _O_BINARY);
	::_setmode(1, _O_BINARY);
	::_setmode(2, _O_BINARY);
#endif
	const std::string& Mode = Arguments[2];
	if (Mode == "echo") // prints its arguments, each with a zero byte after it
	{
		for (size_t Index = 3; Index < Arguments.size(); ++Index)
		{
			std::fwrite(Arguments[Index].c_str(), 1, Arguments[Index].size() + 1, stdout);
		}
		return 0;
	}
	if (Mode == "late")
	{
		std::this_thread::sleep_for(std::chrono::milliseconds(500));
		std::fputs("late", stdout);
		return 0;
	}
	if (Mode == "chatter") // 10 MB of stderr before it looks at its input, and nothing on stdout
	{
		const std::string Block = std::string(9999, '.') + "\n";
		for (int Count = 0; Count < 1024; ++Count) { std::fputs(Block.c_str(), stderr); }
		std::fputs("last words\n", stderr);
		char Buffer[65536];
		while (std::fread(Buffer, 1, sizeof(Buffer), stdin) > 0) {}
		return 3;
	}
	if (Mode == "count") // reads everything and says how much it was
	{
		std::vector<char> Buffer(1 << 20);
		size_t Total = 0;
		while (const size_t Count = std::fread(Buffer.data(), 1, Buffer.size(), stdin)) { Total += Count; }
		std::fprintf(stderr, "%s\n", std::to_string(Total).c_str());
		return 0;
	}
	if (Mode == "linger") // prints its number and stays for a minute
	{
		std::printf("%lu\n", OwnNumber());
		std::fflush(stdout);
		for (int Count = 0; Count < 6000; ++Count)
		{
			std::this_thread::sleep_for(std::chrono::milliseconds(10));
#if !defined(_WIN32)
			// Here a closed pipe ends a program that prints. On Windows it must end without printing: the job does that.
			std::fputc('.', stdout);
			std::fflush(stdout);
#endif
		}
		return 0;
	}
	if (Mode == "app" && Arguments.size() == 6) // stands in for the app: plays, records, says so, and waits to be killed
	{
		ToolFolder = fs::u8path(Arguments[3]);
		StarProcess Player;
		std::string Number;
		uint8_t Byte = 0;
		size_t Bytes = 0;
		StartChild(Player, StarProcess::Pipe::Output, {"linger"});
		while (Byte != '\n' && Player.Read(&Byte, 1, Bytes) != StarProcess::ReadResult::End) { Number.append(Bytes, char(Byte)); }
		StarVideoWriter Recorder;
		bool Ok = Recorder.Open(Arguments[4], 1280, 720, 30);
		for (int Frame = 0; Frame < 30 && Ok; ++Frame) { Ok = Recorder.Write(Numbered(Frame, 1280, 720).data()); }
		std::ofstream(fs::u8path(Arguments[5])) << (Ok ? Number : "0\n");
		std::this_thread::sleep_for(std::chrono::seconds(60));
		return 0;
	}
	return 2;
}

static void ArgumentsArriveUnchanged()
{
	const std::vector<std::string> Pieces = {"\\", "\\", "\\", "\"", "\"", " ", " ", "\t", "\n", "a", "Z", "-", "'", "%", "^", "&", "*", "?", "$", u8"\u00fc", u8"\U0001F3AD"};
	std::vector<std::string> Sent = {"", "a b", "\\", "\\\\\"", "C:\\with space\\", "\"", "\\\"", "a\\\\b", "%PATH%", "a\\\"b c", " ", "\"\"", "last\\"};
	std::mt19937 Random(20261222);
	int Wrong = 0;
	int Count = 0;
	for (int Round = 0; Round < 100; ++Round)
	{
		std::string Expected;
		for (const std::string& Argument : Sent) { Expected.append(Argument.c_str(), Argument.size() + 1); }
		Count += int(Sent.size());
		Sent.insert(Sent.begin(), "echo");
		StarProcess Child;
		bool Ended = false;
		Wrong += StartChild(Child, StarProcess::Pipe::Output, Sent) && ReadAll(Child, 30.0, Ended) == Expected && Ended && Child.Finish(5.0) == 0 ? 0 : 1;
		Sent.clear();
		for (int Argument = 0; Argument < 60; ++Argument)
		{
			Sent.emplace_back();
			for (size_t Length = Random() % 9; Length > 0; --Length) { Sent.back() += Pieces[Random() % Pieces.size()]; }
		}
	}
	Expect(Wrong == 0, "arguments arrive unchanged", std::to_string(Count) + " sent, " + std::to_string(Wrong) + " of 100 rounds wrong");
}

static void QuietAndTalkativePrograms()
{
	{
		StarProcess Child;
		StartChild(Child, StarProcess::Pipe::Output, {"late"});
		uint8_t Early[16];
		std::memset(Early, 7, sizeof(Early));
		size_t Bytes = 1;
		const Clock::time_point Start = Clock::now();
		bool Ok = Child.Read(Early, sizeof(Early), Bytes) == StarProcess::ReadResult::Nothing && Bytes == 0;
		const double Took = Since(Start);
		bool Ended = false;
		Ok = Ok && ReadAll(Child, 30.0, Ended) == "late" && Ended && Child.Finish(5.0) == 0;
		for (const uint8_t Byte : Early) { Ok = Ok && Byte == 7; } // a read that was given up must not fill it later
		Expect(Ok && Took < 0.4, "a read without data returns soon and lets go of its buffer", Seconds(Took));
	}
	{
		StarProcess Child;
		const Clock::time_point Start = Clock::now();
		StartChild(Child, StarProcess::Pipe::Output, {"chatter"});
		bool Ended = false;
		const std::string Text = ReadAll(Child, 30.0, Ended);
		const std::string Last = Child.Error();
		const int Exit = Child.Finish(5.0);
		Expect(Ended && Text.empty() && Last == "last words" && Exit == 3, "10 MB of stderr with a quiet stdout", Seconds(Since(Start)) + " " + Last + ", exit " + std::to_string(Exit));
	}
	{
		StarProcess Child;
		const Clock::time_point Start = Clock::now();
		StartChild(Child, StarProcess::Pipe::Input, {"chatter"});
		const std::vector<uint8_t> Lots(8 << 20);
		const bool Written = Child.Write(Lots.data(), Lots.size());
		const int Exit = Child.Finish(20.0);
		Expect(Written && Exit == 3 && Child.Error() == "last words", "10 MB of stderr while we write", Seconds(Since(Start)) + " exit " + std::to_string(Exit));
	}
}

static void KillAndTimeLimit()
{
	StarProcess Child;
	const std::vector<uint8_t> Lots(8 << 20);
	StartChild(Child, StarProcess::Pipe::Input, {"linger"});
	Clock::time_point Start = Clock::now();
	std::thread Killer([&Child] { std::this_thread::sleep_for(std::chrono::milliseconds(300)); Child.Kill(); });
	const bool Written = Child.Write(Lots.data(), Lots.size());
	Killer.join();
	Expect(!Written && Since(Start) < 2.0, "kill unblocks a write that nobody reads", Seconds(Since(Start)));

	StartChild(Child, StarProcess::Pipe::Input, {"linger"});
	Start = Clock::now();
	Killer = std::thread([&Child] { std::this_thread::sleep_for(std::chrono::milliseconds(300)); Child.Kill(); });
	int Exit = Child.Finish(30.0);
	Killer.join();
	Expect(Exit != 0 && Exit != -1 && Since(Start) < 2.0, "kill unblocks the wait for the end", Seconds(Since(Start)) + " exit " + std::to_string(Exit));

	StartChild(Child, StarProcess::Pipe::Input, {"linger"});
	Start = Clock::now();
	Exit = Child.Finish(0.3);
	Expect(Exit == -1 && Since(Start) < 2.0, "a program that does not finish in time is ended", Seconds(Since(Start)));
}

// If a program that stays gets the pipe of a program that ends, the end of that pipe is never seen.
static void StartTogether()
{
	constexpr int Rounds = 25;
	int Wrong = 0;
	const Clock::time_point Start = Clock::now();
	for (int Round = 0; Round < Rounds; ++Round)
	{
		StarProcess Ending[3];
		StarProcess Staying[3];
		std::atomic<int> Waiting{0};
		std::vector<std::thread> Threads;
		for (int Index = 0; Index < 6; ++Index)
		{
			Threads.emplace_back([&, Index] {
				for (++Waiting; Waiting < 6;) {} // so that all six start within microseconds
				Index < 3 ? StartChild(Ending[Index], StarProcess::Pipe::Output, {"echo", "x"}) : StartChild(Staying[Index - 3], StarProcess::Pipe::Output, {"linger"});
			});
		}
		for (std::thread& Thread : Threads) { Thread.join(); }
		for (StarProcess& Child : Ending)
		{
			bool Ended = false;
			Wrong += ReadAll(Child, Wrong == 0 ? 10.0 : 0.5, Ended) == std::string("x", 2) && Ended ? 0 : 1;
		}
	}
	Expect(Wrong == 0, "programs started at the same moment do not share pipes", std::to_string(Wrong) + " of " + std::to_string(3 * Rounds) + " wrong, " + Seconds(Since(Start)));
}

// The engine has many files open. A program that got one of them would keep it open after the engine closed it.
static void ProgramsGetNothingElse()
{
	StarProcess Child;
	uint8_t Byte = 0;
	size_t Bytes = 0;
#if defined(_WIN32)
	SECURITY_ATTRIBUTES Inheritable = {sizeof(Inheritable), nullptr, 1};
	HANDLE Ends[2] = {};
	::CreatePipe(&Ends[0], &Ends[1], &Inheritable, 0);
#else
	int Ends[2] = {-1, -1};
	if (::pipe(Ends) == 0) { ::fcntl(Ends[0], F_SETFL, O_NONBLOCK); }
#endif
	StartChild(Child, StarProcess::Pipe::Output, {"linger"});
	while (Bytes == 0 && Child.Read(&Byte, 1, Bytes) != StarProcess::ReadResult::End) {}
	// A pipe reports its end when nobody can write to it any more.
#if defined(_WIN32)
	::CloseHandle(Ends[1]);
	const bool Alone = !::PeekNamedPipe(Ends[0], nullptr, 0, nullptr, nullptr, nullptr) && ::GetLastError() == ERROR_BROKEN_PIPE;
	::CloseHandle(Ends[0]);
#else
	::close(Ends[1]);
	const bool Alone = ::read(Ends[0], &Byte, 1) == 0;
	::close(Ends[0]);
#endif
	Expect(Bytes == 1 && Alone, "a program gets none of our other open files");
}

// Windows can refuse to take this many bytes in one call.
static void BigPicture()
{
	const std::vector<uint8_t> Picture(size_t(5120) * 2880 * 4, 1);
	StarProcess Child;
	StartChild(Child, StarProcess::Pipe::Input, {"count"});
	const Clock::time_point Start = Clock::now();
	const bool Written = Child.Write(Picture.data(), Picture.size());
	const int Exit = Child.Finish(20.0);
	Expect(Written && Exit == 0 && Child.Error() == std::to_string(Picture.size()), "a whole 5K picture is written", Child.Error() + " bytes in " + Seconds(Since(Start)));
}

// On Windows a path over 260 characters needs a prefix. FFmpeg adds it by itself, so the app passes plain paths.
static void LongPath(const fs::path& Work)
{
	fs::path Folder = Work;
	for (int Depth = 0; Depth < 5; ++Depth)
	{
		Folder /= std::string(60, char('a' + Depth));
		std::error_code Ignored;
#if defined(_WIN32)
		fs::create_directory(L"\\\\?\\" + fs::path(Folder).make_preferred().wstring(), Ignored);
#else
		fs::create_directory(Folder, Ignored);
#endif
	}
	const std::string Path = (Folder / "long.mp4").u8string();
	StarVideoWriter Writer;
	bool Ok = Writer.Open(Path, 1280, 720, 30);
	for (int Frame = 0; Frame < 10 && Ok; ++Frame) { Ok = Writer.Write(Numbered(Frame, 1280, 720).data()); }
	Ok = Ok && Writer.Close(30.0);
	StarVideoReader Reader;
	StarFrameRate Rate;
	std::vector<uint8_t> Pixels(StarVideoReader::FrameBytes);
	Ok = Ok && Reader.Open(Path, Rate) && Reader.Read(Pixels.data()) && NumberOf(Pixels, StarVideoReader::Width, StarVideoReader::Height) == 0;
	Expect(Ok, "a very long path can be written and read", std::to_string(Path.size()) + " characters " + Writer.Error() + " " + Reader.Error());
}

static void AppIsKilled(const fs::path& Work)
{
	const fs::path Video = Work / "orphan.mp4";
	const fs::path Note = Work / "orphan.txt";
	fs::remove(Video);
	fs::remove(Note);
	// Pipe::Input, because an Output program is in a job on Windows, and that job would take the recorder with it.
	StarProcess App;
	StartChild(App, StarProcess::Pipe::Input, {"app", ToolFolder.u8string(), Video.u8string(), Note.u8string()});
	unsigned long Number = 0;
	for (const Clock::time_point Start = Clock::now(); Number == 0 && Since(Start) < 60.0;)
	{
		std::this_thread::sleep_for(std::chrono::milliseconds(20));
		std::string Line;
		std::ifstream File(Note);
		if (std::getline(File, Line) && !File.eof()) { Number = std::strtoul(Line.c_str(), nullptr, 10); } // a whole line
	}
	const Watched Player(Number);
	const bool Ran = Player.Runs();
	App.Kill();
	App.Finish(5.0);
	const Clock::time_point Killed = Clock::now();
	while (Player.Runs() && Since(Killed) < 5.0) { std::this_thread::sleep_for(std::chrono::milliseconds(10)); }
	Expect(Ran && !Player.Runs(), "a player ends when the app is killed", Seconds(Since(Killed)) + ", number " + std::to_string(Number));
	std::string Text;
	while (Text.find(",30") == std::string::npos && Since(Killed) < 20.0)
	{
		std::this_thread::sleep_for(std::chrono::milliseconds(100));
		Text = Describe(Video.u8string());
	}
	Expect(Text.find(",30") != std::string::npos, "a recorder still completes its file, with all 30 frames", Seconds(Since(Killed)) + " " + Text);
}

int main(int Argc, char** Argv)
{
	const std::vector<std::string> Arguments = OwnArguments(Argc, Argv);
	if (Arguments.size() < 3) { return 2; }
	ThisProgram = fs::absolute(fs::u8path(Arguments[0])).u8string();
	if (Arguments[1] == "child") { return PlayChild(Arguments); }
	ToolFolder = fs::absolute(fs::u8path(Arguments[1]));
	const fs::path Work = fs::absolute(fs::u8path(Arguments[2]));
	fs::create_directories(Work);

#if !defined(__APPLE__)
	if (Arguments.size() > 3)
	{
		Cameras(std::atoi(Arguments[3].c_str()));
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
	Expect(NoLeak(Before), "40 stops at random moments leak nothing", Seconds(Since(Start)) + ", " + std::to_string(OpenHandles() - Before) + " more open");

	{
		std::ofstream(Work / "broken.mp4") << "this is not a video";
		StarVideoReader Reader;
		StarFrameRate Rate;
		const bool Opened = Reader.Open((Work / "broken.mp4").u8string(), Rate);
		Expect(!Opened && !Reader.Error().empty(), "a broken file gives a reason", Reader.Error());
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
		const bool Written = Child.Write(Lots.data(), Lots.size());
		const int Exit = Child.Finish(5.0); // negative on Windows, where FFmpeg returns its own error numbers
		Expect(!Written && Exit != 0 && Exit != -1, "writing to a program that quit is an error, not a crash", Child.Error() + ", exit " + std::to_string(Exit));
	}
	{
		StarProcess Child;
		bool Started = Child.Start(StarTool("missing"), {}, StarProcess::Pipe::Output); // Windows keeps handles from the first time
		const int Open = OpenHandles();
		for (int Round = 0; Round < 40; ++Round)
		{
			Started = Child.Start(StarTool("missing"), {}, Round % 2 ? StarProcess::Pipe::Input : StarProcess::Pipe::Output) || Started;
		}
		Expect(!Started && !Child.Error().empty() && NoLeak(Open), "a missing program gives a reason and leaks nothing", Child.Error() + ", " + std::to_string(OpenHandles() - Open) + " more open");
	}
	ArgumentsArriveUnchanged();
	QuietAndTalkativePrograms();
	KillAndTimeLimit();
	StartTogether();
	ProgramsGetNothingElse();
	BigPicture();
	LongPath(Work);
	AppIsKilled(Work);
	{
		StarVideoWriter Writer;
		const bool Opened = Writer.Open((Work / "aborted.mp4").u8string(), 1280, 720, 30);
		std::thread Aborter([&Writer] { std::this_thread::sleep_for(std::chrono::milliseconds(200)); Writer.Abort(); });
		const Clock::time_point Began = Clock::now();
		const std::vector<uint8_t> Frame = Numbered(1, 1280, 720);
		while (Writer.Write(Frame.data())) {}
		Aborter.join();
		Expect(Opened && !Writer.Close(5.0) && Since(Began) < 2.0, "abort from another thread ends a recording", Seconds(Since(Began)));
	}
#if !defined(_WIN32)
	SlowStart(Work);
	RefusedEncoder(Work);
#endif
	RecordWindow((Work / "5k.mp4").u8string(), 5120, 2880, "4096,2304", "a 5K window is recorded");
	RecordWindow((Work / "tall.mp4").u8string(), 2160, 3840, "2160,3840", "a tall 4K window keeps its size");
	{
		StarVideoWriter Writer;
		std::thread Aborter([&Writer] { std::this_thread::sleep_for(std::chrono::milliseconds(40)); Writer.Abort(); });
		const Clock::time_point Began = Clock::now();
		// 5K, because a small picture can be through before the abort when there is no graphics card to ask.
		const bool Opened = Writer.Open((Work / "cancelled.mp4").u8string(), 5120, 2880, 30);
		Aborter.join();
		Expect(!Opened && Since(Began) < 1.0, "abort while the encoder is starting", Seconds(Since(Began)));
	}
#if !defined(__APPLE__)
	Cameras(0);
#endif
	std::printf("%s\n", Failures == 0 ? "ALL PASSED" : "FAILED");
	return Failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
