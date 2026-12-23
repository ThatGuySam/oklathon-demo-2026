// Placeholder until AVAssetReader and AVAssetWriter are used here. Nothing plays or records yet; both say so.
#include "StarVideo.h"

struct StarVideoReader::Impl
{
};

StarVideoReader::StarVideoReader() = default;
StarVideoReader::~StarVideoReader() = default;

bool StarVideoReader::Open(const std::string&, StarFrameRate&)
{
	return false;
}

bool StarVideoReader::Read(uint8_t*)
{
	return false;
}

void StarVideoReader::Stop()
{
}

std::string StarVideoReader::Error() const
{
	return "This iPad version cannot play video files yet";
}

struct StarVideoWriter::Impl
{
};

StarVideoWriter::StarVideoWriter() = default;
StarVideoWriter::~StarVideoWriter() = default;

bool StarVideoWriter::Open(const std::string&, int, int, int)
{
	return false;
}

bool StarVideoWriter::Write(const uint8_t*)
{
	return false;
}

bool StarVideoWriter::Close(double)
{
	return false;
}

void StarVideoWriter::Abort()
{
}

std::string StarVideoWriter::Format() const
{
	return "H.264";
}

std::string StarVideoWriter::Error() const
{
	return "This iPad version cannot record yet";
}
