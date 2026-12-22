// LD_PRELOAD stand-in for USB webcams on Linux, for machines with no camera and no loopback driver.
// The folder named by FAKE_DEV replaces /dev for cameras. A file videoN in it that starts with "FAKE" becomes a camera.
// Rest of the file: KIND and frame file. A file called fake-stuck in the current folder makes ended programs look alive.
// Kinds: yuyv, mjpeg, both (YUYV 720p at 10 fps, MJPEG 720p at 30), meta (no pictures), nv12, busy, unplug (dies after 20 frames).
#define _GNU_SOURCE
#include <dirent.h>
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <linux/videodev2.h>
#include <poll.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <sys/timerfd.h>
#include <sys/wait.h>
#include <unistd.h>

#define BUFFERS 8
static struct
{
	int fd, on, count, head, queued[BUFFERS], queue_length, frames;
	char kind[16], source[512];
	uint8_t* picture;
	size_t picture_size, length;
	uint32_t width, height, pixel, sequence;
	void* memory[BUFFERS];
	int memfd;
} cam = {.fd = -1, .memfd = -1};

// Raw system calls until setup() runs: the address checker calls mmap before any constructor.
static int early_open(const char* path, int flags, ...)
{
	va_list list;
	va_start(list, flags);
	const int mode = va_arg(list, int);
	va_end(list);
	return (int)syscall(SYS_openat, AT_FDCWD, path, flags, mode);
}
static int early_ioctl(int fd, unsigned long request, ...)
{
	va_list list;
	va_start(list, request);
	void* argument = va_arg(list, void*);
	va_end(list);
	return (int)syscall(SYS_ioctl, fd, request, argument);
}
static void* early_mmap(void* address, size_t length, int protection, int flags, int fd, off_t offset)
{
	return (void*)syscall(SYS_mmap, address, length, protection, flags, fd, offset);
}
static int early_close(int fd) { return (int)syscall(SYS_close, fd); }

static int (*real_open)(const char*, int, ...) = early_open;
static int (*real_ioctl)(int, unsigned long, ...) = early_ioctl;
static void* (*real_mmap)(void*, size_t, int, int, int, off_t) = early_mmap;
static int (*real_close)(int) = early_close;

__attribute__((constructor)) static void setup(void)
{
	real_open = dlsym(RTLD_NEXT, "open");
	real_ioctl = dlsym(RTLD_NEXT, "ioctl");
	real_mmap = dlsym(RTLD_NEXT, "mmap");
	real_close = dlsym(RTLD_NEXT, "close");
}

static int open_any(const char* path, int flags, int mode)
{
	const int fd = real_open(path, flags, mode); // A real open first, so real permissions apply.
	const char* name = strrchr(path, '/');
	if (fd < 0 || !name || strncmp(name, "/video", 6) != 0) return fd;
	char text[600] = {0};
	if (pread(fd, text, sizeof(text) - 1, 0) < 4 || strncmp(text, "FAKE", 4) != 0) return fd;
	real_close(fd);
	free(cam.picture);
	memset(&cam, 0, sizeof(cam));
	cam.memfd = -1;
	sscanf(text, "FAKE %15s %511s", cam.kind, cam.source);
	const int source = real_open(cam.source, O_RDONLY);
	if (source >= 0)
	{
		cam.picture_size = (size_t)lseek(source, 0, SEEK_END);
		cam.picture = malloc(cam.picture_size + 1);
		if (pread(source, cam.picture, cam.picture_size, 0) < 0) abort();
		real_close(source);
	}
	else // Plain grey, as raw YUYV.
	{
		cam.picture_size = 1280 * 720 * 2;
		cam.picture = malloc(cam.picture_size);
		memset(cam.picture, 128, cam.picture_size);
	}
	cam.width = 1280, cam.height = 720;
	cam.fd = timerfd_create(CLOCK_MONOTONIC, TFD_NONBLOCK | TFD_CLOEXEC);
	return cam.fd;
}
int open(const char* path, int flags, ...)
{
	va_list list;
	va_start(list, flags);
	const int mode = va_arg(list, int);
	va_end(list);
	const char* folder = getenv("FAKE_DEV");
	char moved[600];
	if (folder && strncmp(path, "/dev/video", 10) == 0)
	{
		snprintf(moved, sizeof(moved), "%s%s", folder, path + 4);
		path = moved;
	}
	return open_any(path, flags, mode);
}
DIR* opendir(const char* path)
{
	DIR* (*real_opendir)(const char*) = (DIR * (*)(const char*)) dlsym(RTLD_NEXT, "opendir");
	const char* folder = getenv("FAKE_DEV");
	return real_opendir(folder && strcmp(path, "/dev") == 0 ? folder : path);
}
pid_t waitpid(pid_t pid, int* status, int options)
{
	pid_t (*real_waitpid)(pid_t, int*, int) = (pid_t(*)(pid_t, int*, int))dlsym(RTLD_NEXT, "waitpid");
	return (options & WNOHANG) && access("fake-stuck", F_OK) == 0 ? 0 : real_waitpid(pid, status, options);
}
int open64(const char* path, int flags, ...) __attribute__((alias("open")));
int close(int fd)
{
	if (fd >= 0 && fd == cam.fd) cam.fd = -1;
	return real_close(fd);
}
static int fail(int code)
{
	errno = code;
	return -1;
}
static int is(const char* kind) { return strcmp(cam.kind, kind) == 0; }
static int format_at(uint32_t index, uint32_t* pixel)
{
	if (is("both")) { if (index > 1) return 0; *pixel = index ? V4L2_PIX_FMT_MJPEG : V4L2_PIX_FMT_YUYV; return 1; }
	if (index > 0) return 0;
	*pixel = is("yuyv") || is("busy") || is("unplug") ? V4L2_PIX_FMT_YUYV : is("nv12") ? V4L2_PIX_FMT_NV12 : V4L2_PIX_FMT_MJPEG;
	return 1;
}
static int camera(unsigned long request, void* argument)
{
	const int dead = is("unplug") && cam.frames >= 20;
	switch ((uint32_t)request)
	{
	case (uint32_t)VIDIOC_QUERYCAP: {
		struct v4l2_capability* c = argument;
		memset(c, 0, sizeof(*c));
		strcpy((char*)c->driver, "uvcvideo");
		snprintf((char*)c->card, sizeof(c->card), "Fake %s camera", cam.kind);
		strcpy((char*)c->bus_info, "usb-0000:00:14.0-3");
		c->version = 0x70300;
		c->device_caps = is("meta") ? V4L2_CAP_META_CAPTURE | V4L2_CAP_STREAMING : V4L2_CAP_VIDEO_CAPTURE | V4L2_CAP_STREAMING;
		c->capabilities = V4L2_CAP_VIDEO_CAPTURE | V4L2_CAP_META_CAPTURE | V4L2_CAP_STREAMING | V4L2_CAP_DEVICE_CAPS;
		return 0;
	}
	case (uint32_t)VIDIOC_ENUM_FMT: {
		struct v4l2_fmtdesc* f = argument;
		return format_at(f->index, &f->pixelformat) ? 0 : fail(EINVAL);
	}
	case (uint32_t)VIDIOC_ENUM_FRAMESIZES: {
		struct v4l2_frmsizeenum* s = argument;
		static const uint32_t sizes[][2] = {{640, 480}, {1280, 720}, {1920, 1080}};
		if (s->index > 2) return fail(EINVAL);
		s->type = V4L2_FRMSIZE_TYPE_DISCRETE;
		s->discrete.width = sizes[s->index][0], s->discrete.height = sizes[s->index][1];
		return 0;
	}
	case (uint32_t)VIDIOC_ENUM_FRAMEINTERVALS: {
		struct v4l2_frmivalenum* i = argument;
		if (i->index > 0) return fail(EINVAL);
		i->type = V4L2_FRMIVAL_TYPE_DISCRETE;
		i->discrete.numerator = 1;
		i->discrete.denominator = is("both") && i->pixel_format == V4L2_PIX_FMT_YUYV && i->width > 640 ? 10 : 30;
		return 0;
	}
	case (uint32_t)VIDIOC_G_FMT:
	case (uint32_t)VIDIOC_TRY_FMT:
	case (uint32_t)VIDIOC_S_FMT: {
		struct v4l2_format* f = argument;
		if (f->type != V4L2_BUF_TYPE_VIDEO_CAPTURE) return fail(EINVAL);
		if ((uint32_t)request == (uint32_t)VIDIOC_S_FMT && is("busy")) return fail(EBUSY);
		uint32_t pixel = 0, found = 0;
		for (uint32_t index = 0; format_at(index, &pixel); ++index) found |= pixel == f->fmt.pix.pixelformat;
		if (!found) format_at(0, &f->fmt.pix.pixelformat);
		cam.pixel = f->fmt.pix.pixelformat;
		f->fmt.pix.width = 1280, f->fmt.pix.height = 720; // The test pictures are 1280x720.
		f->fmt.pix.field = V4L2_FIELD_NONE;
		f->fmt.pix.bytesperline = cam.pixel == V4L2_PIX_FMT_YUYV ? 2560 : 0;
		f->fmt.pix.sizeimage = 1280 * 720 * 2;
		f->fmt.pix.colorspace = V4L2_COLORSPACE_SRGB;
		cam.length = 1280 * 720 * 2;
		return 0;
	}
	case (uint32_t)VIDIOC_G_PARM:
	case (uint32_t)VIDIOC_S_PARM: {
		struct v4l2_streamparm* p = argument;
		p->parm.capture.capability = V4L2_CAP_TIMEPERFRAME;
		p->parm.capture.timeperframe.numerator = 1, p->parm.capture.timeperframe.denominator = 30;
		return 0;
	}
	case (uint32_t)VIDIOC_G_INPUT: *(int*)argument = 0; return 0;
	case (uint32_t)VIDIOC_S_INPUT: return 0;
	case (uint32_t)VIDIOC_ENUMINPUT: {
		struct v4l2_input* i = argument;
		if (i->index) return fail(EINVAL);
		strcpy((char*)i->name, "Camera 1");
		i->type = V4L2_INPUT_TYPE_CAMERA;
		return 0;
	}
	case (uint32_t)VIDIOC_REQBUFS: {
		struct v4l2_requestbuffers* r = argument;
		if (r->memory != V4L2_MEMORY_MMAP) return fail(EINVAL);
		if (r->count > BUFFERS) r->count = BUFFERS;
		cam.count = (int)r->count;
		cam.queue_length = 0;
		if (cam.memfd >= 0) real_close(cam.memfd);
		cam.memfd = -1;
		if (r->count == 0) return 0;
		cam.memfd = memfd_create("camera", MFD_CLOEXEC);
		cam.length = (cam.length + 4095) & ~(size_t)4095;
		if (ftruncate(cam.memfd, (off_t)(cam.length * r->count)) != 0) return -1;
		for (uint32_t n = 0; n < r->count; ++n)
			cam.memory[n] = real_mmap(NULL, cam.length, PROT_READ | PROT_WRITE, MAP_SHARED, cam.memfd, (off_t)(cam.length * n));
		return 0;
	}
	case (uint32_t)VIDIOC_QUERYBUF: {
		struct v4l2_buffer* b = argument;
		if ((int)b->index >= cam.count) return fail(EINVAL);
		b->length = (uint32_t)cam.length;
		b->m.offset = (uint32_t)(cam.length * b->index);
		b->flags = 0;
		return 0;
	}
	case (uint32_t)VIDIOC_QBUF: {
		struct v4l2_buffer* b = argument;
		if (dead) return fail(ENODEV);
		if (cam.queue_length >= cam.count || (int)b->index >= cam.count) return fail(EINVAL);
		cam.queued[cam.queue_length++] = (int)b->index;
		return 0;
	}
	case (uint32_t)VIDIOC_STREAMON: {
		if (cam.queue_length < 1) return fail(EINVAL);
		const struct itimerspec every = {{0, 33333333}, {0, 33333333}};
		cam.on = 1;
		return timerfd_settime(cam.fd, 0, &every, NULL);
	}
	case (uint32_t)VIDIOC_STREAMOFF: cam.on = 0; return 0;
	case (uint32_t)VIDIOC_DQBUF: {
		struct v4l2_buffer* b = argument;
		uint64_t ticks = 0;
		if (dead) return fail(ENODEV);
		if (!cam.on) return fail(EINVAL);
		if (read(cam.fd, &ticks, sizeof(ticks)) != sizeof(ticks) || cam.queue_length == 0) return fail(EAGAIN);
		const int index = cam.queued[0];
		memmove(cam.queued, cam.queued + 1, sizeof(int) * (size_t)--cam.queue_length);
		memcpy(cam.memory[index], cam.picture, cam.picture_size);
		b->index = (uint32_t)index;
		b->bytesused = (uint32_t)cam.picture_size;
		b->flags = V4L2_BUF_FLAG_TIMESTAMP_MONOTONIC;
		b->field = V4L2_FIELD_NONE;
		b->sequence = cam.sequence++;
		b->length = (uint32_t)cam.length;
		struct timespec now;
		clock_gettime(CLOCK_MONOTONIC, &now);
		b->timestamp.tv_sec = now.tv_sec, b->timestamp.tv_usec = now.tv_nsec / 1000;
		++cam.frames;
		return 0;
	}
	default: return fail(ENOTTY);
	}
}
int ioctl(int fd, unsigned long request, ...)
{
	va_list list;
	va_start(list, request);
	void* argument = va_arg(list, void*);
	va_end(list);
	return fd >= 0 && fd == cam.fd ? camera(request, argument) : real_ioctl(fd, request, argument);
}
void* mmap(void* address, size_t length, int protection, int flags, int fd, off_t offset)
{
	return real_mmap(address, length, protection, flags, fd >= 0 && fd == cam.fd ? cam.memfd : fd, offset);
}
void* mmap64(void* address, size_t length, int protection, int flags, int fd, off_t offset) __attribute__((alias("mmap")));
