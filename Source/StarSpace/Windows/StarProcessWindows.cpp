#include "StarProcess.h"

#include <mutex>
#include <random>

// Inside Unreal only its own wrapper may include the Windows headers. The end of this file closes it again.
#if __has_include("Windows/AllowWindowsPlatformTypes.h")
#include "Windows/AllowWindowsPlatformTypes.h"
#else
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#endif
#include <process.h>

namespace
{
	struct HandleCloser
	{
		void operator()(HANDLE Value) const { ::CloseHandle(Value); }
	};
	using Handle = std::unique_ptr<void, HandleCloser>;

	constexpr DWORD ReadWait = 50; // milliseconds
	constexpr DWORD LastWordsWait = 500; // milliseconds, for stderr after the data pipe closed
	constexpr DWORD EndWait = 5000; // milliseconds. A killed program ends at once, unless a driver holds it
	constexpr DWORD PipeBytes = 1 << 20; // also the most that one call moves: Windows can refuse to take a 5K picture at once
	constexpr UINT KilledExit = 137; // what a killed program returns on the other systems

	DWORD Portion(size_t Size) { return Size < PipeBytes ? DWORD(Size) : PipeBytes; }

	/** Takes a handle that was just made. False when the call that made it failed. */
	bool Keep(Handle& Into, HANDLE Made)
	{
		Into.reset(Made == INVALID_HANDLE_VALUE ? nullptr : Made);
		return Into != nullptr;
	}

	bool MakePipe(Handle& ReadEnd, Handle& WriteEnd, DWORD Bytes)
	{
		HANDLE Ends[2] = {};
		return ::CreatePipe(&Ends[0], &Ends[1], nullptr, Bytes) && Keep(ReadEnd, Ends[0]) && Keep(WriteEnd, Ends[1]);
	}

	/** Only a named pipe can be read with a time limit. It takes one visitor, and that is us, one line later. */
	bool MakeTimedPipe(Handle& ReadEnd, Handle& WriteEnd)
	{
		std::random_device Random;
		const std::wstring Name = L"\\\\.\\pipe\\StarSpace." + std::to_wstring(Random()) + L"." + std::to_wstring(Random());
		return Keep(ReadEnd, ::CreateNamedPipeW(Name.c_str(),
				   PIPE_ACCESS_INBOUND | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
				   PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 0, PipeBytes, 0, nullptr))
			&& Keep(WriteEnd, ::CreateFileW(Name.c_str(), GENERIC_WRITE, 0, nullptr, OPEN_EXISTING, 0, nullptr));
	}

	/** Windows ends the programs in this job when its last handle closes, so also when the app crashes. */
	bool MakeJob(Handle& Job)
	{
		JOBOBJECT_EXTENDED_LIMIT_INFORMATION Limits = {};
		Limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
		return Keep(Job, ::CreateJobObjectW(nullptr, nullptr))
			&& ::SetInformationJobObject(Job.get(), JobObjectExtendedLimitInformation, &Limits, sizeof(Limits));
	}

	/** False when Text is not UTF-8. */
	bool Widen(const std::string& Text, std::wstring& Out)
	{
		Out.resize(Text.size()); // UTF-16 never needs more units than UTF-8 needs bytes
		const int Length = Text.empty() ? 0
			: ::MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, Text.data(), int(Text.size()), Out.data(), int(Out.size()));
		Out.resize(size_t(Length));
		return Text.empty() || Length > 0;
	}

	/** Adds an argument the way CommandLineToArgvW takes it apart, which is how FFmpeg reads its command line. */
	void AddArgument(std::wstring& Line, const std::wstring& Argument)
	{
		Line += L' ';
		if (!Argument.empty() && Argument.find_first_of(L" \t\n\v\"") == std::wstring::npos)
		{
			Line += Argument;
			return;
		}
		Line += L'"';
		size_t Slashes = 0;
		for (const wchar_t Character : Argument)
		{
			if (Character == L'\\')
			{
				++Slashes;
				continue;
			}
			Line.append(Character == L'"' ? Slashes * 2 + 1 : Slashes, L'\\'); // backslashes count double before a quote
			Slashes = 0;
			Line += Character;
		}
		Line.append(Slashes * 2, L'\\');
		Line += L'"';
	}

	std::string Explain(DWORD Problem)
	{
		wchar_t Wide[256];
		const DWORD Length = ::FormatMessageW(
			FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS | FORMAT_MESSAGE_MAX_WIDTH_MASK, nullptr, Problem, 0,
			Wide, 256, nullptr);
		char Narrow[256 * 3];
		const int Bytes = Length == 0 ? 0
			: ::WideCharToMultiByte(CP_UTF8, 0, Wide, int(Length), Narrow, int(sizeof(Narrow)), nullptr, nullptr);
		return Bytes > 0 ? std::string(Narrow, size_t(Bytes)) : "Windows error " + std::to_string(Problem);
	}

	/**
	 * Standard is stdin, stdout and stderr: three different handles. The program gets these and no others, so a program
	 * started at the same moment cannot hold a pipe of this one open. Job may be null. Returns the Windows error, or 0.
	 */
	DWORD Launch(const std::wstring& Path, std::wstring& Line, HANDLE (&Standard)[3], HANDLE Job, HANDLE& OutProcess)
	{
		for (const HANDLE Each : Standard)
		{
			if (!::SetHandleInformation(Each, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT))
			{
				return ::GetLastError();
			}
		}
		const DWORD Count = Job ? 2 : 1;
		SIZE_T Bytes = 0;
		::InitializeProcThreadAttributeList(nullptr, Count, 0, &Bytes); // this call only tells the size
		const std::unique_ptr<uint8_t[]> Memory(new uint8_t[Bytes]);
		STARTUPINFOEXW Startup = {};
		Startup.StartupInfo.cb = sizeof(Startup);
		Startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
		Startup.StartupInfo.hStdInput = Standard[0];
		Startup.StartupInfo.hStdOutput = Standard[1];
		Startup.StartupInfo.hStdError = Standard[2];
		Startup.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(Memory.get());
		if (!::InitializeProcThreadAttributeList(Startup.lpAttributeList, Count, 0, &Bytes))
		{
			return ::GetLastError();
		}
		PROCESS_INFORMATION Made = {};
		const bool Started = ::UpdateProcThreadAttribute(Startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
								 Standard, sizeof(Standard), nullptr, nullptr)
			&& (!Job || ::UpdateProcThreadAttribute(Startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_JOB_LIST,
					&Job, sizeof(Job), nullptr, nullptr))
			&& ::CreateProcessW(Path.c_str(), Line.data(), nullptr, nullptr, true, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT,
				nullptr, nullptr, &Startup.StartupInfo, &Made);
		const DWORD Problem = Started ? 0 : ::GetLastError();
		::DeleteProcThreadAttributeList(Startup.lpAttributeList);
		if (Started)
		{
			::CloseHandle(Made.hThread);
			OutProcess = Made.hProcess;
		}
		return Problem;
	}
}

struct StarProcess::Impl
{
	std::mutex Lock; // guards Process, which Kill uses from another thread, and Text, which the stderr thread fills
	Handle Process;
	Handle Job;		// only for Pipe::Output
	Handle Data;	// our end
	Handle Arrived; // set when a read of Data is over
	Handle Errors;	// our end
	Handle Drainer; // the thread that reads Errors, so a talkative program never has to wait for us
	std::string Text;

	static unsigned __stdcall Drain(void* Owner)
	{
		Impl& S = *static_cast<Impl*>(Owner);
		char Buffer[2048];
		DWORD Count = 0;
		while (::ReadFile(S.Errors.get(), Buffer, sizeof(Buffer), &Count, nullptr))
		{
			std::lock_guard<std::mutex> Guard(S.Lock);
			S.Text.append(Buffer, Count);
			if (S.Text.size() > 8192)
			{
				S.Text.erase(0, S.Text.size() - 4096);
			}
		}
		return 0;
	}

	void AwaitLastWords()
	{
		if (Drainer)
		{
			::WaitForSingleObject(Drainer.get(), LastWordsWait);
		}
	}

	// Call it when the program has ended, was killed or never started. Waits without the lock: Kill needs it.
	void End()
	{
		if (Process)
		{
			::WaitForSingleObject(Process.get(), EndWait);
		}
		// Errors closed with the program, so the thread is done. If somebody still holds the other end, stop reading anyway.
		while (Drainer && ::WaitForSingleObject(Drainer.get(), 100) == WAIT_TIMEOUT)
		{
			::CancelSynchronousIo(Drainer.get());
		}
		Drainer.reset();
		Errors.reset();
		Data.reset();
		Arrived.reset();
		Job.reset();
		std::lock_guard<std::mutex> Guard(Lock);
		Process.reset();
	}

	bool Fail(const std::string& Program, DWORD Problem)
	{
		End();
		Text = Program + ": " + Explain(Problem);
		return false;
	}
};

StarProcess::StarProcess()
	: Self(new Impl)
{
}

StarProcess::~StarProcess()
{
	Kill();
	Self->End();
}

bool StarProcess::Start(const std::string& Program, const std::vector<std::string>& Arguments, Pipe Data)
{
	Impl& S = *Self;
	Kill();
	S.End();
	S.Text.clear();

	std::wstring Path;
	if (!Widen(Program, Path))
	{
		return S.Fail(Program, ::GetLastError());
	}
	std::wstring Line = L"\"" + Path + L"\"";
	for (const std::string& Argument : Arguments)
	{
		std::wstring Wide;
		if (!Widen(Argument, Wide))
		{
			return S.Fail(Program, ::GetLastError());
		}
		AddArgument(Line, Wide);
	}

	// The stderr thread comes before the program, so no program ever runs without it.
	const bool Reads = Data == Pipe::Output;
	Handle Null;
	Handle Theirs;
	Handle TheirErrors;
	if (!Keep(Null, ::CreateFileW(L"NUL", Reads ? GENERIC_READ : GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE,
			nullptr, OPEN_EXISTING, 0, nullptr))
		|| !(Reads ? MakeTimedPipe(S.Data, Theirs) : MakePipe(Theirs, S.Data, PipeBytes))
		|| (Reads && !(Keep(S.Arrived, ::CreateEventW(nullptr, true, false, nullptr)) && MakeJob(S.Job)))
		|| !MakePipe(S.Errors, TheirErrors, 0)
		|| !Keep(S.Drainer, reinterpret_cast<HANDLE>(::_beginthreadex(nullptr, 0, &Impl::Drain, &S, 0, nullptr))))
	{
		return S.Fail(Program, ::GetLastError());
	}

	HANDLE Standard[3] = {Reads ? Null.get() : Theirs.get(), Reads ? Theirs.get() : Null.get(), TheirErrors.get()};
	HANDLE Started = nullptr;
	const DWORD Problem = Launch(Path, Line, Standard, S.Job.get(), Started);
	// While we hold the program's ends too, its pipes never report their end.
	Theirs.reset();
	TheirErrors.reset();
	if (Problem != 0)
	{
		return S.Fail(Program, Problem);
	}
	std::lock_guard<std::mutex> Guard(S.Lock);
	S.Process.reset(Started);
	return true;
}

StarProcess::ReadResult StarProcess::Read(uint8_t* To, size_t Capacity, size_t& OutBytes)
{
	Impl& S = *Self;
	OutBytes = 0;
	OVERLAPPED Pending = {};
	Pending.hEvent = S.Arrived.get();
	DWORD Count = 0;
	DWORD Problem = ::ReadFile(S.Data.get(), To, Portion(Capacity), nullptr, &Pending) ? 0 : ::GetLastError();
	if (Problem == ERROR_IO_PENDING)
	{
		// Until it is over, Windows may write to To at any moment. So end it here, and take what still arrived.
		if (::WaitForSingleObject(S.Arrived.get(), ReadWait) != WAIT_OBJECT_0)
		{
			::CancelIoEx(S.Data.get(), &Pending);
		}
		Problem = 0;
	}
	if (Problem == 0 && !::GetOverlappedResult(S.Data.get(), &Pending, &Count, true))
	{
		Problem = ::GetLastError();
	}
	if (Problem == 0 && Count > 0)
	{
		OutBytes = Count;
		return ReadResult::Data;
	}
	if (Problem == 0 || Problem == ERROR_OPERATION_ABORTED)
	{
		return ReadResult::Nothing;
	}
	S.AwaitLastWords();
	return ReadResult::End;
}

bool StarProcess::Write(const uint8_t* From, size_t Size)
{
	while (Size > 0)
	{
		// Waits as long as the pipe is full. Kill ends the program, which closes the other end, which ends this call.
		DWORD Count = 0;
		if (!::WriteFile(Self->Data.get(), From, Portion(Size), &Count, nullptr))
		{
			Self->AwaitLastWords();
			return false;
		}
		From += Count;
		Size -= Count;
	}
	return true;
}

int StarProcess::Finish(double TimeoutSeconds)
{
	Impl& S = *Self;
	S.Data.reset();
	if (!S.Process)
	{
		return -1;
	}
	if (::WaitForSingleObject(S.Process.get(), DWORD(TimeoutSeconds * 1000.0)) != WAIT_OBJECT_0)
	{
		Kill();
		S.End();
		return -1;
	}
	// FFmpeg returns its negative error numbers here, and crashes are negative too. Only -1 has a meaning of its own,
	// so a program that returns it gets 255, as on the other systems.
	DWORD Exit = 0;
	::GetExitCodeProcess(S.Process.get(), &Exit);
	S.End();
	return Exit == DWORD(-1) ? 255 : int(Exit);
}

void StarProcess::Kill()
{
	std::lock_guard<std::mutex> Guard(Self->Lock);
	if (Self->Process)
	{
		::TerminateProcess(Self->Process.get(), KilledExit);
	}
}

std::string StarProcess::Error() const
{
	std::lock_guard<std::mutex> Guard(Self->Lock);
	const std::string& Text = Self->Text;
	const char* const Blank = " \t\r\n";
	const size_t Last = Text.find_last_not_of(Blank);
	if (Last == std::string::npos)
	{
		return std::string();
	}
	const size_t Break = Text.find_last_of("\r\n", Last);
	const size_t First = Text.find_first_not_of(Blank, Break == std::string::npos ? 0 : Break + 1);
	return Text.substr(First, Last - First + 1 < 200 ? Last - First + 1 : 200);
}

#if __has_include("Windows/HideWindowsPlatformTypes.h")
#include "Windows/HideWindowsPlatformTypes.h"
#endif
