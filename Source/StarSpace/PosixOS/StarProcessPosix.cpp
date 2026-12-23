#include "StarProcess.h"

#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstring>
#include <mutex>

#include <fcntl.h>
#include <poll.h>
#include <pthread.h>
#include <spawn.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#if defined(__APPLE__)
#include <crt_externs.h>
#else
#include <sys/syscall.h>
extern char** environ;
#endif

struct StarProcess::Impl
{
	std::mutex Lock; // guards Pid, which Kill uses from another thread
	pid_t Pid = -1;
	int Data = -1;
	int Errors = -1;
	std::string Text;

	static void Close(int& Descriptor)
	{
		if (Descriptor >= 0)
		{
			::close(Descriptor);
			Descriptor = -1;
		}
	}

	// Both ends are close-on-exec, so a program started at the same moment cannot hold this pipe open.
	static bool MakePipe(int (&Ends)[2])
	{
#if defined(__APPLE__)
		if (::pipe(Ends) != 0)
		{
			return false;
		}
		::fcntl(Ends[0], F_SETFD, FD_CLOEXEC);
		::fcntl(Ends[1], F_SETFD, FD_CLOEXEC);
		return true;
#else
		return ::pipe2(Ends, O_CLOEXEC) == 0;
#endif
	}

	// For pictures we write to Ends[1]. A Mac pipe holds 64 KB, which is too slow for 5K. A pair of sockets can hold 1 MB.
	static bool MakeInputPipe(int (&Ends)[2])
	{
#if defined(__APPLE__)
		if (::socketpair(AF_UNIX, SOCK_STREAM, 0, Ends) != 0)
		{
			return false;
		}
		const int Bytes = 1 << 20;
		::setsockopt(Ends[1], SOL_SOCKET, SO_SNDBUF, &Bytes, sizeof(Bytes));
		::fcntl(Ends[0], F_SETFD, FD_CLOEXEC);
		::fcntl(Ends[1], F_SETFD, FD_CLOEXEC);
		return true;
#else
		return MakePipe(Ends);
#endif
	}

	void Drain(int WaitMilliseconds)
	{
		while (Errors >= 0)
		{
			char Buffer[2048];
			const ssize_t Count = ::read(Errors, Buffer, sizeof(Buffer));
			if (Count > 0)
			{
				Text.append(Buffer, size_t(Count));
				if (Text.size() > 8192)
				{
					Text.erase(0, Text.size() - 4096);
				}
				continue;
			}
			if (Count == 0)
			{
				Close(Errors);
				return;
			}
			if (errno == EINTR)
			{
				continue;
			}
			pollfd Wait = {Errors, POLLIN, 0};
			if (errno != EAGAIN || WaitMilliseconds <= 0 || ::poll(&Wait, 1, WaitMilliseconds) <= 0)
			{
				return;
			}
		}
	}

	// Returns true once the program has ended and been collected. Never waits: Kill needs the same lock.
	bool Collect(int& OutExit)
	{
		std::lock_guard<std::mutex> Guard(Lock);
		int Status = 0;
		const pid_t Result = Pid > 0 ? ::waitpid(Pid, &Status, WNOHANG) : -1;
		if (Result == 0 || (Result < 0 && Pid > 0 && errno == EINTR))
		{
			return false;
		}
		OutExit = Result < 0 ? -1 : WIFEXITED(Status) ? WEXITSTATUS(Status) : 128 + WTERMSIG(Status);
		Pid = -1;
		return true;
	}

	// A killed program ends within milliseconds, unless a driver holds it.
	void End()
	{
		int Exit = 0;
		while (!Collect(Exit))
		{
			::usleep(1000);
		}
		Close(Data);
		Close(Errors);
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
	Kill();
	Self->End();
	Self->Text.clear();

	int DataPipe[2] = {-1, -1};
	int ErrorPipe[2] = {-1, -1};
	if (!(Data == Pipe::Output ? Impl::MakePipe(DataPipe) : Impl::MakeInputPipe(DataPipe)) || !Impl::MakePipe(ErrorPipe))
	{
		Self->Text = std::strerror(errno);
		Impl::Close(DataPipe[0]);
		Impl::Close(DataPipe[1]);
		return false;
	}
	const int Ours = Data == Pipe::Output ? 0 : 1;
	::fcntl(DataPipe[Ours], F_SETFL, O_NONBLOCK);
	::fcntl(ErrorPipe[0], F_SETFL, O_NONBLOCK);

	posix_spawn_file_actions_t Actions;
	posix_spawn_file_actions_init(&Actions);
	if (Data == Pipe::Output)
	{
		posix_spawn_file_actions_addopen(&Actions, STDIN_FILENO, "/dev/null", O_RDONLY, 0);
		posix_spawn_file_actions_adddup2(&Actions, DataPipe[1], STDOUT_FILENO);
	}
	else
	{
		posix_spawn_file_actions_adddup2(&Actions, DataPipe[0], STDIN_FILENO);
		posix_spawn_file_actions_addopen(&Actions, STDOUT_FILENO, "/dev/null", O_WRONLY, 0);
	}
	posix_spawn_file_actions_adddup2(&Actions, ErrorPipe[1], STDERR_FILENO);

	// Unreal ignores SIGPIPE and more. With the defaults back, a decoder ends by itself if the app goes away.
	sigset_t Every;
	sigfillset(&Every);
	sigset_t None;
	sigemptyset(&None);
	posix_spawnattr_t Attributes;
	posix_spawnattr_init(&Attributes);
	posix_spawnattr_setsigdefault(&Attributes, &Every);
	posix_spawnattr_setsigmask(&Attributes, &None);
	posix_spawnattr_setpgroup(&Attributes, 0);
	int Flags = POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK | POSIX_SPAWN_SETPGROUP;
#if defined(__APPLE__)
	Flags |= POSIX_SPAWN_CLOEXEC_DEFAULT;
	char** const Environment = *_NSGetEnviron();
#else
	// Linux has no such flag, so mark what the engine opened (close_range, CLOSE_RANGE_CLOEXEC, Linux 5.11).
	::syscall(436, 3u, ~0u, 4u);
	char** const Environment = environ;
#endif
	posix_spawnattr_setflags(&Attributes, static_cast<short>(Flags));

	std::vector<char*> Argv = {const_cast<char*>(Program.c_str())};
	for (const std::string& Argument : Arguments)
	{
		Argv.push_back(const_cast<char*>(Argument.c_str()));
	}
	Argv.push_back(nullptr);

	pid_t NewPid = -1;
	const int Failure = ::posix_spawn(&NewPid, Program.c_str(), &Actions, &Attributes, Argv.data(), Environment);
	posix_spawnattr_destroy(&Attributes);
	posix_spawn_file_actions_destroy(&Actions);
	Impl::Close(DataPipe[1 - Ours]);
	Impl::Close(ErrorPipe[1]);
	if (Failure != 0)
	{
		Impl::Close(DataPipe[Ours]);
		Impl::Close(ErrorPipe[0]);
		Self->Text = Program + ": " + std::strerror(Failure);
		return false;
	}
	std::lock_guard<std::mutex> Guard(Self->Lock);
	Self->Pid = NewPid;
	Self->Data = DataPipe[Ours];
	Self->Errors = ErrorPipe[0];
	return true;
}

StarProcess::ReadResult StarProcess::Read(uint8_t* To, size_t Capacity, size_t& OutBytes)
{
	OutBytes = 0;
	for (int Attempt = 0; Attempt < 2; ++Attempt)
	{
		const ssize_t Count = ::read(Self->Data, To, Capacity);
		if (Count > 0)
		{
			OutBytes = size_t(Count);
			return ReadResult::Data;
		}
		if (Count == 0 || (errno != EAGAIN && errno != EINTR))
		{
			Self->Drain(500);
			return ReadResult::End;
		}
		if (Attempt == 0)
		{
			pollfd Waits[2] = {{Self->Data, POLLIN, 0}, {Self->Errors, POLLIN, 0}};
			::poll(Waits, 2, 50);
			Self->Drain(0);
		}
	}
	return ReadResult::Nothing;
}

bool StarProcess::Write(const uint8_t* From, size_t Size)
{
	// Writing to a program that has gone raises SIGPIPE, which would end the app. Blocked, it becomes EPIPE.
	sigset_t Broken;
	sigemptyset(&Broken);
	sigaddset(&Broken, SIGPIPE);
	::pthread_sigmask(SIG_BLOCK, &Broken, nullptr);
	while (Size > 0)
	{
		const ssize_t Count = ::write(Self->Data, From, Size);
		if (Count > 0)
		{
			From += Count;
			Size -= size_t(Count);
		}
		else if (errno == EAGAIN || errno == ENOBUFS) // ENOBUFS: the system has no memory for the socket at this moment
		{
			pollfd Waits[2] = {{Self->Data, POLLOUT, 0}, {Self->Errors, POLLIN, 0}};
			::poll(Waits, 2, 50);
			Self->Drain(0);
		}
		else if (errno != EINTR)
		{
			Self->Drain(500);
			return false;
		}
	}
	return true;
}

int StarProcess::Finish(double TimeoutSeconds)
{
	Impl::Close(Self->Data);
	const auto Deadline = std::chrono::steady_clock::now() + std::chrono::duration<double>(TimeoutSeconds);
	int Exit = -1;
	while (!Self->Collect(Exit))
	{
		if (std::chrono::steady_clock::now() > Deadline)
		{
			Kill();
			Self->End();
			return -1;
		}
		Self->Drain(5);
		if (Self->Errors < 0)
		{
			::usleep(5000);
		}
	}
	Self->Drain(0);
	return Exit;
}

void StarProcess::Kill()
{
	std::lock_guard<std::mutex> Guard(Self->Lock);
	if (Self->Pid > 0)
	{
		::kill(Self->Pid, SIGKILL);
	}
}

std::string StarProcess::Error() const
{
	const char* const Blank = " \t\r\n";
	const size_t Last = Self->Text.find_last_not_of(Blank);
	if (Last == std::string::npos)
	{
		return std::string();
	}
	const size_t Break = Self->Text.find_last_of("\r\n", Last);
	const size_t First = Self->Text.find_first_not_of(Blank, Break == std::string::npos ? 0 : Break + 1);
	return Self->Text.substr(First, Last - First + 1 < 200 ? Last - First + 1 : 200);
}
