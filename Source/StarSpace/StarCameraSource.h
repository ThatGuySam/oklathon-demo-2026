// Live camera frames. Mac and iOS use AVFoundation, Windows and Linux use the bundled FFmpeg.
#pragma once

#include <chrono>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

struct StarCameraDevice
{
	std::string Id; // stable while the camera stays plugged in
	std::string Name;
};

/** Tightly packed BGRA, top row first. */
struct StarCameraFrame
{
	std::vector<uint8_t> Pixels;
	int Width = 0;
	int Height = 0;
	std::chrono::steady_clock::time_point Arrived; // in the app, not in the camera
};

/** Game thread only. Nothing here waits for a camera, except the destructor. No Unreal types. */
class StarCameraSource
{
public:
	enum class State
	{
		Off,
		AwaitingPermission, // Mac and iOS only
		Starting,
		Running,
		Failed // Error() says why; Open tries again
	};

	StarCameraSource();
	~StarCameraSource(); // closes, then waits at most 3 s for the camera to be released
	StarCameraSource(const StarCameraSource&) = delete;
	StarCameraSource& operator=(const StarCameraSource&) = delete;

	/**
	 * Looks for cameras and opens the one with this Id, or the one after it when Next is set.
	 * Opens the first camera when Id is empty or unplugged. Asks for permission first where the system requires it.
	 */
	void Open(const std::string& Id, bool Next);
	void Close();
	/**
	 * Changes Camera to the one after it, or to the first if it is unplugged or empty. Empty when there is no camera.
	 * Opens nothing. False on Windows and Linux, where looking for cameras would hold up the game thread.
	 */
	static bool Next(StarCameraDevice& Camera);
	State Poll() const;
	/** The camera Open chose. Empty until it is known. */
	StarCameraDevice Device() const;
	/** Swaps in the newest frame. False when there is no new one. Older frames are dropped. */
	bool TakeFrame(StarCameraFrame& InOutFrame);
	std::string Error() const;

private:
	struct Impl;
	std::unique_ptr<Impl> Self;
};
