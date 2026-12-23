#if !defined(__APPLE__)
#include "StarCameraSource.h"

#include "StarProcess.h"
#include "StarTools.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <fstream>
#include <mutex>
#include <thread>

namespace
{
	constexpr int Width = 1280;
	constexpr int Height = 720;
	constexpr std::chrono::milliseconds ListLimit{3000};
	constexpr std::chrono::milliseconds FirstFrameLimit{3500}; // per mode; listing plus both modes fit the app's 12 s limit
	constexpr std::chrono::milliseconds ReleaseLimit{3000};
	using Clock = std::chrono::steady_clock;
	using Arguments = std::vector<std::string>;
#if defined(_WIN32)
	const char* const Driver = "dshow";
	const char* const Prefix = "video=";
	const std::vector<Arguments> Modes = {{"-video_size", "1280x720", "-framerate", "30"}, {}};
#else
	const char* const Driver = "v4l2";
	const char* const Prefix = "";
	// Compressed first: over USB 2 a raw 720p picture often arrives only 5 to 10 times a second.
	const std::vector<Arguments> Modes = {{"-input_format", "mjpeg", "-video_size", "1280x720"}, {"-video_size", "1280x720"}};
#endif

	std::vector<StarCameraDevice> List(const std::atomic<bool>& Stopped)
	{
		// FFmpeg prints "* id [name] (kinds)" for the default camera and "  id [name] (kinds)" for the others.
		StarProcess Child;
		std::vector<StarCameraDevice> Out;
		bool Alive = Child.Start(StarTool("ffmpeg"), {"-hide_banner", "-sources", Driver}, StarProcess::Pipe::Output);
		std::string Text;
		for (const auto Deadline = Clock::now() + ListLimit; Alive && !Stopped && Clock::now() < Deadline;)
		{
			uint8_t Buffer[4096];
			size_t Bytes = 0;
			Alive = Child.Read(Buffer, sizeof(Buffer), Bytes) != StarProcess::ReadResult::End;
			Text.append(reinterpret_cast<const char*>(Buffer), Bytes);
		}
		for (size_t At = 0; At < Text.size();)
		{
			size_t End = Text.find('\n', At);
			End = End == std::string::npos ? Text.size() : End;
			const std::string Line = Text.substr(At, End - At);
			At = End + 1;
			const size_t Name = Line.find(" [");
			const size_t Kind = Line.rfind("] (");
			// Linux cameras are always "(none)". Only a plain "(audio)" is certainly not a camera.
			if (Line.size() < 3 || Line[1] != ' ' || Name == std::string::npos || Kind == std::string::npos || Kind < Name
				|| Line.compare(Kind, 9, "] (audio)") == 0)
			{
				continue;
			}
			const std::string Id = Line.substr(2, Name - 2);
#if !defined(_WIN32)
			// A webcam also has nodes without pictures. The kernel numbers the nodes of one camera; 0 has the pictures.
			std::ifstream IndexFile("/sys/class/video4linux/" + Id.substr(Id.rfind('/') + 1) + "/index");
			int NodeIndex = 0;
			if (IndexFile >> NodeIndex && NodeIndex != 0)
			{
				continue;
			}
#endif
			Out.push_back({Id, Line.substr(Name + 2, Kind - Name - 2)});
		}
		std::sort(Out.begin(), Out.end(), [](const StarCameraDevice& A, const StarCameraDevice& B) { return A.Id < B.Id; });
		return Out;
	}

	/** One opening of one camera. The worker keeps it alive, so a camera stuck in its driver never holds up the app. */
	struct Session
	{
		std::atomic<StarCameraSource::State> Now{StarCameraSource::State::Starting};
		std::atomic<bool> Stopped{false};
		std::mutex Lock; // guards everything below
		std::condition_variable Ended;
		bool Released = false;
		StarCameraDevice Chosen;
		StarCameraFrame Newest;
		bool Fresh = false;
		std::string Reason;

		void WaitUntilReleased()
		{
			std::unique_lock<std::mutex> Guard(Lock);
			Ended.wait_for(Guard, ReleaseLimit, [this] { return Released; });
		}

		void Fail(const std::string& Why)
		{
			std::lock_guard<std::mutex> Guard(Lock);
			Reason = Why;
			Now = StarCameraSource::State::Failed;
		}

		void Run(const std::string& Id, bool Next)
		{
			const std::vector<StarCameraDevice> Found = List(Stopped);
			if (Found.empty())
			{
				// Without FFmpeg no camera can be found. The check can take seconds, so it runs here and not on the game thread.
				const std::string Problem = Stopped ? std::string() : StarToolsProblem();
				return Fail(Problem.empty() ? "No camera found" : Problem);
			}
			size_t Index = 0;
			while (Index < Found.size() && Found[Index].Id != Id)
			{
				++Index;
			}
			Index = Index == Found.size() ? 0 : (Index + (Next ? 1 : 0)) % Found.size();
			{
				std::lock_guard<std::mutex> Guard(Lock);
				Chosen = Found[Index];
			}
			std::string Why;
			for (size_t Mode = 0; Mode < Modes.size() && !Stopped && Now != StarCameraSource::State::Running; ++Mode)
			{
				Why = Capture(Found[Index].Id, Modes[Mode]);
			}
			Fail(Why);
		}

		/** Runs until the camera or the app stops. Returns the reason. */
		std::string Capture(const std::string& Id, const Arguments& Mode)
		{
			const std::string Size = "w=" + std::to_string(Width) + ":h=" + std::to_string(Height);
			Arguments Command = {"-nostdin", "-hide_banner", "-loglevel", "error", "-fflags", "nobuffer", "-f", Driver};
			Command.insert(Command.end(), Mode.begin(), Mode.end());
			const Arguments Rest = {"-i", Prefix + Id, "-an", "-vf",
				"scale=" + Size + ":force_original_aspect_ratio=decrease,pad=" + Size + ":x=(ow-iw)/2:y=(oh-ih)/2,setsar=1",
				"-fps_mode", "passthrough", "-pix_fmt", "bgra", "-f", "rawvideo", "pipe:1"};
			Command.insert(Command.end(), Rest.begin(), Rest.end());

			StarProcess Child;
			std::vector<uint8_t> Frame(size_t(Width) * Height * 4);
			size_t Filled = 0;
			bool Alive = Child.Start(StarTool("ffmpeg"), Command, StarProcess::Pipe::Output);
			const auto Deadline = Clock::now() + FirstFrameLimit;
			while (Alive && !Stopped && (Now == StarCameraSource::State::Running || Clock::now() < Deadline))
			{
				size_t Bytes = 0;
				Alive = Child.Read(Frame.data() + Filled, Frame.size() - Filled, Bytes) != StarProcess::ReadResult::End;
				Filled += Bytes;
				if (Filled == Frame.size())
				{
					Filled = 0;
					std::lock_guard<std::mutex> Guard(Lock);
					Newest.Pixels = Frame;
					Newest.Width = Width;
					Newest.Height = Height;
					Newest.Arrived = Clock::now();
					Fresh = true;
					Now = StarCameraSource::State::Running;
				}
			}
			return Alive ? "the camera sends no pictures" : Child.Error();
		}
	};
}

struct StarCameraSource::Impl
{
	std::shared_ptr<Session> Live;
	bool Open() const { return Live && !Live->Stopped; }
};

StarCameraSource::StarCameraSource()
	: Self(new Impl)
{
}

StarCameraSource::~StarCameraSource()
{
	Close();
	if (Self->Live)
	{
		Self->Live->WaitUntilReleased();
	}
}

void StarCameraSource::Open(const std::string& Id, bool Next)
{
	Close();
	const std::shared_ptr<Session> Previous = Self->Live;
	Self->Live = std::make_shared<Session>();
	std::thread([S = Self->Live, Previous, Id, Next] {
		if (Previous)
		{
			Previous->WaitUntilReleased(); // it may be the same camera
		}
		if (!S->Stopped)
		{
			S->Run(Id, Next);
		}
		std::lock_guard<std::mutex> Guard(S->Lock);
		S->Released = true;
		S->Ended.notify_all();
	}).detach();
}

void StarCameraSource::Close()
{
	if (Self->Live)
	{
		Self->Live->Stopped = true; // the worker looks at this every 50 ms
	}
}

bool StarCameraSource::Next(StarCameraDevice&) { return false; }

StarCameraSource::State StarCameraSource::Poll() const { return Self->Open() ? Self->Live->Now.load() : State::Off; }

StarCameraDevice StarCameraSource::Device() const
{
	if (!Self->Live)
	{
		return {};
	}
	std::lock_guard<std::mutex> Guard(Self->Live->Lock);
	return Self->Live->Chosen;
}

bool StarCameraSource::TakeFrame(StarCameraFrame& InOutFrame)
{
	if (!Self->Open())
	{
		return false;
	}
	std::lock_guard<std::mutex> Guard(Self->Live->Lock);
	if (!Self->Live->Fresh)
	{
		return false;
	}
	std::swap(InOutFrame, Self->Live->Newest);
	Self->Live->Fresh = false;
	return true;
}

std::string StarCameraSource::Error() const
{
	if (!Self->Live)
	{
		return {};
	}
	std::lock_guard<std::mutex> Guard(Self->Live->Lock);
	return Self->Live->Reason;
}
#endif
