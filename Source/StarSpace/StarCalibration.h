// Portable projector-camera calibration math. No engine or platform dependencies.
// Coordinates are normalized with a top-left origin; quads are ordered TL, TR, BR, BL.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <string>
#include <vector>

namespace StarCalibration
{
	struct Vec2
	{
		double X = 0.0;
		double Y = 0.0;
	};

	// Row-major 3x3 projective transform.
	struct Homography
	{
		double M[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1};
	};

	struct DetectParams
	{
		double MinPeak = 18.0;           // Minimum luma rise (0..255) of a fiducial over the baseline.
		double MinSnr = 8.0;             // Peak must exceed this multiple of the robust noise level.
		double ThresholdFraction = 0.5;  // Blob pixels are those above this fraction of the peak.
		double MinDominance = 0.7;       // Share of all above-threshold energy held by the chosen blob.
		int MinPixels = 4;
		double MaxAreaFraction = 0.2;    // Blob may not cover more than this fraction of the frame.
	};

	struct BlobResult
	{
		bool Ok = false;
		Vec2 Center;
		double Peak = 0.0;
		double Noise = 0.0;
		double Dominance = 0.0;
		int Pixels = 0;
		std::string Reason;
	};

	struct SolveParams
	{
		double MinCameraQuadArea = 0.002;  // Detected fiducial quad area, fraction of the camera frame.
		double MinPointSeparation = 0.02;
		double RangeTolerance = 0.02;      // Projector corners may overshoot 0..1 by this much before rejection.
		double MinOutputArea = 0.01;       // Output quad area, fraction of the projector frame.
	};

	inline double Cross(const Vec2& O, const Vec2& A, const Vec2& B)
	{
		return (A.X - O.X) * (B.Y - O.Y) - (A.Y - O.Y) * (B.X - O.X);
	}

	inline double Distance(const Vec2& A, const Vec2& B)
	{
		return std::hypot(A.X - B.X, A.Y - B.Y);
	}

	inline bool IsFinite(const Vec2& P)
	{
		return std::isfinite(P.X) && std::isfinite(P.Y);
	}

	// Signed shoelace area. Positive for clockwise order in top-left-origin coordinates.
	inline double SignedArea(const Vec2 Quad[4])
	{
		double Sum = 0.0;
		for (int Index = 0; Index < 4; ++Index)
		{
			const Vec2& A = Quad[Index];
			const Vec2& B = Quad[(Index + 1) % 4];
			Sum += A.X * B.Y - B.X * A.Y;
		}
		return 0.5 * Sum;
	}

	// True when the quad is strictly convex in either winding.
	inline bool IsConvex(const Vec2 Quad[4])
	{
		int Positive = 0;
		int Negative = 0;
		for (int Index = 0; Index < 4; ++Index)
		{
			const double Turn = Cross(Quad[Index], Quad[(Index + 1) % 4], Quad[(Index + 2) % 4]);
			if (Turn > 1e-12)
			{
				++Positive;
			}
			else if (Turn < -1e-12)
			{
				++Negative;
			}
		}
		return Positive == 4 || Negative == 4;
	}

	inline bool SolveLinear8(double A[8][8], double B[8], double Out[8])
	{
		for (int Col = 0; Col < 8; ++Col)
		{
			int Pivot = Col;
			for (int Row = Col + 1; Row < 8; ++Row)
			{
				if (std::fabs(A[Row][Col]) > std::fabs(A[Pivot][Col]))
				{
					Pivot = Row;
				}
			}
			if (std::fabs(A[Pivot][Col]) < 1e-10)
			{
				return false;
			}
			if (Pivot != Col)
			{
				for (int K = 0; K < 8; ++K)
				{
					std::swap(A[Col][K], A[Pivot][K]);
				}
				std::swap(B[Col], B[Pivot]);
			}
			for (int Row = Col + 1; Row < 8; ++Row)
			{
				const double Factor = A[Row][Col] / A[Col][Col];
				for (int K = Col; K < 8; ++K)
				{
					A[Row][K] -= Factor * A[Col][K];
				}
				B[Row] -= Factor * B[Col];
			}
		}
		for (int Row = 7; Row >= 0; --Row)
		{
			double Sum = B[Row];
			for (int K = Row + 1; K < 8; ++K)
			{
				Sum -= A[Row][K] * Out[K];
			}
			Out[Row] = Sum / A[Row][Row];
			if (!std::isfinite(Out[Row]))
			{
				return false;
			}
		}
		return true;
	}

	// Maps P through H. Returns false when the point lies on or near the horizon line.
	inline bool Apply(const Homography& H, const Vec2& P, Vec2& Out, double* OutW = nullptr)
	{
		const double W = H.M[6] * P.X + H.M[7] * P.Y + H.M[8];
		if (OutW)
		{
			*OutW = W;
		}
		if (!std::isfinite(W) || std::fabs(W) < 1e-9)
		{
			return false;
		}
		Out.X = (H.M[0] * P.X + H.M[1] * P.Y + H.M[2]) / W;
		Out.Y = (H.M[3] * P.X + H.M[4] * P.Y + H.M[5]) / W;
		return IsFinite(Out);
	}

	// Exact four-point homography mapping Src[i] to Dst[i].
	inline bool SolveHomography(const Vec2 Src[4], const Vec2 Dst[4], Homography& Out)
	{
		double A[8][8];
		double B[8];
		for (int Index = 0; Index < 4; ++Index)
		{
			const double X = Src[Index].X;
			const double Y = Src[Index].Y;
			const double U = Dst[Index].X;
			const double V = Dst[Index].Y;
			double* RowU = A[Index * 2];
			double* RowV = A[Index * 2 + 1];
			RowU[0] = X; RowU[1] = Y; RowU[2] = 1; RowU[3] = 0; RowU[4] = 0; RowU[5] = 0; RowU[6] = -X * U; RowU[7] = -Y * U;
			RowV[0] = 0; RowV[1] = 0; RowV[2] = 0; RowV[3] = X; RowV[4] = Y; RowV[5] = 1; RowV[6] = -X * V; RowV[7] = -Y * V;
			B[Index * 2] = U;
			B[Index * 2 + 1] = V;
		}
		double H[8] = {};
		if (!SolveLinear8(A, B, H))
		{
			return false;
		}
		for (int Index = 0; Index < 8; ++Index)
		{
			Out.M[Index] = H[Index];
		}
		Out.M[8] = 1.0;

		// Verify the solution reproduces the correspondences and keeps them on one side of the horizon.
		double FirstW = 0.0;
		for (int Index = 0; Index < 4; ++Index)
		{
			Vec2 Mapped;
			double W = 0.0;
			if (!Apply(Out, Src[Index], Mapped, &W) || Distance(Mapped, Dst[Index]) > 1e-6)
			{
				return false;
			}
			if (Index == 0)
			{
				FirstW = W;
			}
			else if ((W > 0) != (FirstW > 0))
			{
				return false;
			}
		}
		return true;
	}

	// Detects one bright fiducial by differencing a lit frame against a baseline.
	// Images are row-major luma in 0..255, Width x Height. The centre is normalized to 0..1.
	inline BlobResult DetectBlob(const float* Baseline, const float* Lit, int Width, int Height, const DetectParams& Params = DetectParams())
	{
		BlobResult Result;
		if (!Baseline || !Lit || Width < 8 || Height < 8)
		{
			Result.Reason = "invalid frame";
			return Result;
		}
		const size_t Count = static_cast<size_t>(Width) * static_cast<size_t>(Height);

		std::vector<float> Diff(Count);
		for (size_t Index = 0; Index < Count; ++Index)
		{
			Diff[Index] = std::max(0.0f, Lit[Index] - Baseline[Index]);
		}

		// 3x3 box blur suppresses isolated hot pixels before peak and threshold decisions.
		std::vector<float> Smooth(Count, 0.0f);
		for (int Y = 0; Y < Height; ++Y)
		{
			for (int X = 0; X < Width; ++X)
			{
				float Sum = 0.0f;
				int Taps = 0;
				for (int DY = -1; DY <= 1; ++DY)
				{
					const int SY = Y + DY;
					if (SY < 0 || SY >= Height)
					{
						continue;
					}
					for (int DX = -1; DX <= 1; ++DX)
					{
						const int SX = X + DX;
						if (SX < 0 || SX >= Width)
						{
							continue;
						}
						Sum += Diff[static_cast<size_t>(SY) * Width + SX];
						++Taps;
					}
				}
				Smooth[static_cast<size_t>(Y) * Width + X] = Sum / static_cast<float>(Taps);
			}
		}

		// Robust noise estimate from the absolute signed difference.
		std::vector<float> Absolute(Count);
		for (size_t Index = 0; Index < Count; ++Index)
		{
			Absolute[Index] = std::fabs(Lit[Index] - Baseline[Index]);
		}
		std::nth_element(Absolute.begin(), Absolute.begin() + Count / 2, Absolute.end());
		Result.Noise = 1.4826 * Absolute[Count / 2] + 0.5;

		float Peak = 0.0f;
		for (float Value : Smooth)
		{
			Peak = std::max(Peak, Value);
		}
		Result.Peak = Peak;
		if (Peak < Params.MinPeak)
		{
			Result.Reason = "no visible fiducial (weak change)";
			return Result;
		}
		if (Peak < Params.MinSnr * Result.Noise)
		{
			Result.Reason = "fiducial lost in noise";
			return Result;
		}

		const float Threshold = static_cast<float>(std::max(Params.ThresholdFraction * Peak, 4.0 * Result.Noise));

		// 4-connected components over above-threshold pixels; keep the most energetic one.
		std::vector<int32_t> Labels(Count, -1);
		std::vector<int32_t> Stack;
		double TotalWeight = 0.0;
		double BestWeight = 0.0;
		double BestSumX = 0.0;
		double BestSumY = 0.0;
		int BestPixels = 0;
		bool BestTouchesBorder = false;
		int32_t NextLabel = 0;

		for (size_t Seed = 0; Seed < Count; ++Seed)
		{
			if (Labels[Seed] >= 0 || Smooth[Seed] < Threshold)
			{
				continue;
			}
			const int32_t Label = NextLabel++;
			double Weight = 0.0;
			double SumX = 0.0;
			double SumY = 0.0;
			int Pixels = 0;
			bool TouchesBorder = false;

			Labels[Seed] = Label;
			Stack.clear();
			Stack.push_back(static_cast<int32_t>(Seed));
			while (!Stack.empty())
			{
				const int32_t Current = Stack.back();
				Stack.pop_back();
				const int X = Current % Width;
				const int Y = Current / Width;
				const double PixelWeight = Smooth[static_cast<size_t>(Current)] - Threshold * 0.5f;
				Weight += PixelWeight;
				SumX += PixelWeight * (X + 0.5);
				SumY += PixelWeight * (Y + 0.5);
				++Pixels;
				if (X == 0 || Y == 0 || X == Width - 1 || Y == Height - 1)
				{
					TouchesBorder = true;
				}
				const int NeighbourX[4] = {X - 1, X + 1, X, X};
				const int NeighbourY[4] = {Y, Y, Y - 1, Y + 1};
				for (int N = 0; N < 4; ++N)
				{
					if (NeighbourX[N] < 0 || NeighbourX[N] >= Width || NeighbourY[N] < 0 || NeighbourY[N] >= Height)
					{
						continue;
					}
					const int32_t Next = NeighbourY[N] * Width + NeighbourX[N];
					if (Labels[static_cast<size_t>(Next)] < 0 && Smooth[static_cast<size_t>(Next)] >= Threshold)
					{
						Labels[static_cast<size_t>(Next)] = Label;
						Stack.push_back(Next);
					}
				}
			}

			TotalWeight += Weight;
			if (Weight > BestWeight)
			{
				BestWeight = Weight;
				BestSumX = SumX;
				BestSumY = SumY;
				BestPixels = Pixels;
				BestTouchesBorder = TouchesBorder;
			}
		}

		Result.Pixels = BestPixels;
		Result.Dominance = TotalWeight > 0.0 ? BestWeight / TotalWeight : 0.0;
		if (BestWeight <= 0.0 || BestPixels < Params.MinPixels)
		{
			Result.Reason = "fiducial too small";
			return Result;
		}
		if (BestPixels > Params.MaxAreaFraction * static_cast<double>(Count))
		{
			Result.Reason = "change too large (lighting or exposure shift)";
			return Result;
		}
		if (Result.Dominance < Params.MinDominance)
		{
			Result.Reason = "ambiguous fiducial (reflections or motion)";
			return Result;
		}
		if (BestTouchesBorder)
		{
			Result.Reason = "fiducial clipped by camera frame";
			return Result;
		}

		Result.Center.X = BestSumX / BestWeight / Width;
		Result.Center.Y = BestSumY / BestWeight / Height;
		Result.Ok = IsFinite(Result.Center);
		if (!Result.Ok)
		{
			Result.Reason = "invalid centroid";
		}
		return Result;
	}

	// Given fiducial centres in projector space and their detections in camera space, maps the
	// operator's camera-space target quad into projector space. Returns false with a reason when
	// the geometry is degenerate, folded, or outside the projector frame.
	inline bool SolveProjectorCorners(const Vec2 ProjectorFiducials[4], const Vec2 CameraFiducials[4], const Vec2 CameraTarget[4], Vec2 OutProjector[4], std::string& OutReason, const SolveParams& Params = SolveParams())
	{
		for (int Index = 0; Index < 4; ++Index)
		{
			if (!IsFinite(CameraFiducials[Index]) || !IsFinite(CameraTarget[Index]))
			{
				OutReason = "non-finite input";
				return false;
			}
			if (CameraTarget[Index].X < 0.0 || CameraTarget[Index].X > 1.0 || CameraTarget[Index].Y < 0.0 || CameraTarget[Index].Y > 1.0)
			{
				OutReason = "camera target outside camera frame";
				return false;
			}
			for (int Other = Index + 1; Other < 4; ++Other)
			{
				if (Distance(CameraFiducials[Index], CameraFiducials[Other]) < Params.MinPointSeparation)
				{
					OutReason = "fiducial detections overlap";
					return false;
				}
				if (Distance(CameraTarget[Index], CameraTarget[Other]) < Params.MinPointSeparation)
				{
					OutReason = "camera target corners overlap";
					return false;
				}
			}
		}
		if (!IsConvex(CameraFiducials) || std::fabs(SignedArea(CameraFiducials)) < Params.MinCameraQuadArea)
		{
			OutReason = "fiducial detections are degenerate or too small";
			return false;
		}
		if (!IsConvex(CameraTarget))
		{
			OutReason = "camera target is not a convex quad";
			return false;
		}
		// The target must be clockwise as seen by the camera, or the content would appear mirrored.
		if (SignedArea(CameraTarget) <= 0.0)
		{
			OutReason = "camera target corners are in the wrong order";
			return false;
		}

		Homography CameraToProjector;
		if (!SolveHomography(CameraFiducials, ProjectorFiducials, CameraToProjector))
		{
			OutReason = "homography solve failed";
			return false;
		}

		double ReferenceW = 0.0;
		Vec2 Unused;
		Apply(CameraToProjector, CameraFiducials[0], Unused, &ReferenceW);
		for (int Index = 0; Index < 4; ++Index)
		{
			double W = 0.0;
			if (!Apply(CameraToProjector, CameraTarget[Index], OutProjector[Index], &W) || (W > 0) != (ReferenceW > 0))
			{
				OutReason = "target crosses the projection horizon";
				return false;
			}
			const Vec2& P = OutProjector[Index];
			if (P.X < -Params.RangeTolerance || P.X > 1.0 + Params.RangeTolerance || P.Y < -Params.RangeTolerance || P.Y > 1.0 + Params.RangeTolerance)
			{
				OutReason = "target lies outside the projector frame";
				return false;
			}
			OutProjector[Index].X = std::min(1.0, std::max(0.0, P.X));
			OutProjector[Index].Y = std::min(1.0, std::max(0.0, P.Y));
		}
		if (!IsConvex(OutProjector) || std::fabs(SignedArea(OutProjector)) < Params.MinOutputArea)
		{
			OutReason = "projected target is degenerate or too small";
			return false;
		}
		OutReason.clear();
		return true;
	}
}
