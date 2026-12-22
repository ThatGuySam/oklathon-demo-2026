// Standalone synthetic tests for StarCalibration.h.
// Build: clang++ -std=c++17 -O2 -Wall -Wextra -Wshadow -I. CalibrationTest.cpp -o CalibrationTest && ./CalibrationTest
#include "StarCalibration.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <random>
#include <string>
#include <vector>

using namespace StarCalibration;

namespace
{
	int Failures = 0;

	void Expect(bool Condition, const char* What)
	{
		std::printf("%s %s\n", Condition ? "PASS" : "FAIL", What);
		if (!Condition)
		{
			++Failures;
		}
	}

	const Vec2 ProjectorFiducials[4] = {{0.2, 0.2}, {0.8, 0.2}, {0.8, 0.8}, {0.2, 0.8}};
	constexpr double FiducialHalfSize = 0.04;
	const char* const OutsideProjector = "target lies outside the projector frame";

	bool InUnitFrame(const Vec2& P)
	{
		return P.X >= 0.0 && P.X <= 1.0 && P.Y >= 0.0 && P.Y <= 1.0;
	}

	struct Scene
	{
		int Width = 640;
		int Height = 360;
		Homography ProjectorToCamera;
		double NoiseSigma = 2.0;
		double Ambient = 40.0;
		double Brightness = 150.0;
	};

	Homography MakeProjectorToCamera()
	{
		// A keystoned, rotated view of the projection occupying the middle of the camera frame.
		const Vec2 Projector[4] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
		const Vec2 Camera[4] = {{0.18, 0.14}, {0.83, 0.20}, {0.78, 0.88}, {0.24, 0.80}};
		Homography H;
		SolveHomography(Projector, Camera, H);
		return H;
	}

	bool Invert(const Homography& H, Homography& Out)
	{
		const double* M = H.M;
		const double Det = M[0] * (M[4] * M[8] - M[5] * M[7]) - M[1] * (M[3] * M[8] - M[5] * M[6]) + M[2] * (M[3] * M[7] - M[4] * M[6]);
		if (std::fabs(Det) < 1e-12)
		{
			return false;
		}
		const double I = 1.0 / Det;
		Out.M[0] = (M[4] * M[8] - M[5] * M[7]) * I;
		Out.M[1] = (M[2] * M[7] - M[1] * M[8]) * I;
		Out.M[2] = (M[1] * M[5] - M[2] * M[4]) * I;
		Out.M[3] = (M[5] * M[6] - M[3] * M[8]) * I;
		Out.M[4] = (M[0] * M[8] - M[2] * M[6]) * I;
		Out.M[5] = (M[2] * M[3] - M[0] * M[5]) * I;
		Out.M[6] = (M[3] * M[7] - M[4] * M[6]) * I;
		Out.M[7] = (M[1] * M[6] - M[0] * M[7]) * I;
		Out.M[8] = (M[0] * M[4] - M[1] * M[3]) * I;
		return true;
	}

	// Renders one camera frame: ambient gradient + noise, plus lit projector squares (supersampled).
	std::vector<float> Render(const Scene& S, const std::vector<int>& LitFiducials, std::mt19937& Rng, double ExtraGain = 0.0)
	{
		Homography CameraToProjector;
		Invert(S.ProjectorToCamera, CameraToProjector);
		std::normal_distribution<double> Noise(0.0, S.NoiseSigma);
		std::vector<float> Image(static_cast<size_t>(S.Width) * S.Height);
		for (int Y = 0; Y < S.Height; ++Y)
		{
			for (int X = 0; X < S.Width; ++X)
			{
				double Value = S.Ambient + 20.0 * X / S.Width + ExtraGain;
				double Coverage = 0.0;
				for (int SY = 0; SY < 4; ++SY)
				{
					for (int SX = 0; SX < 4; ++SX)
					{
						const Vec2 CameraPoint = {(X + (SX + 0.5) / 4.0) / S.Width, (Y + (SY + 0.5) / 4.0) / S.Height};
						Vec2 P;
						if (!Apply(CameraToProjector, CameraPoint, P))
						{
							continue;
						}
						for (int F : LitFiducials)
						{
							if (std::fabs(P.X - ProjectorFiducials[F].X) <= FiducialHalfSize && std::fabs(P.Y - ProjectorFiducials[F].Y) <= FiducialHalfSize)
							{
								Coverage += 1.0 / 16.0;
							}
						}
					}
				}
				Value += Coverage * S.Brightness + Noise(Rng);
				Image[static_cast<size_t>(Y) * S.Width + X] = static_cast<float>(std::min(255.0, std::max(0.0, Value)));
			}
		}
		return Image;
	}

	void TestHomographyRoundTrip()
	{
		const Vec2 Src[4] = {{0.1, 0.1}, {0.9, 0.15}, {0.85, 0.9}, {0.12, 0.8}};
		const Vec2 Dst[4] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
		Homography H;
		const bool Solved = SolveHomography(Src, Dst, H);
		Vec2 Mid;
		Apply(H, Vec2{0.5, 0.5}, Mid);
		Expect(Solved && Mid.X > 0.0 && Mid.X < 1.0 && Mid.Y > 0.0 && Mid.Y < 1.0, "homography solves and maps interior to interior");

		const Vec2 Collinear[4] = {{0.1, 0.1}, {0.5, 0.5}, {0.9, 0.9}, {0.3, 0.3}};
		Expect(!SolveHomography(Collinear, Dst, H), "homography rejects collinear points");
	}

	void TestFullPipeline()
	{
		std::mt19937 Rng(1234);
		Scene S;
		S.ProjectorToCamera = MakeProjectorToCamera();

		const std::vector<float> Baseline = Render(S, {}, Rng);
		Vec2 Detected[4];
		bool AllDetected = true;
		double MaxDetectionError = 0.0;
		for (int F = 0; F < 4; ++F)
		{
			const std::vector<float> Lit = Render(S, {F}, Rng);
			const BlobResult Blob = DetectBlob(Baseline.data(), Lit.data(), S.Width, S.Height);
			Vec2 Truth;
			Apply(S.ProjectorToCamera, ProjectorFiducials[F], Truth);
			AllDetected = AllDetected && Blob.Ok;
			Detected[F] = Blob.Center;
			MaxDetectionError = std::max(MaxDetectionError, Distance(Blob.Center, Truth));
		}
		Expect(AllDetected, "all four fiducials detected");
		std::printf("     max centroid error %.5f (normalized)\n", MaxDetectionError);
		Expect(MaxDetectionError < 0.004, "centroid error under 0.4% of frame");

		// Operator marks a target quad in the camera preview: the camera image of a projector-space quad.
		const Vec2 TruthProjector[4] = {{0.1, 0.08}, {0.92, 0.12}, {0.9, 0.95}, {0.05, 0.9}};
		Vec2 CameraTarget[4];
		for (int Index = 0; Index < 4; ++Index)
		{
			Apply(S.ProjectorToCamera, TruthProjector[Index], CameraTarget[Index]);
		}
		Vec2 Out[4];
		std::string Reason;
		const bool Solved = SolveProjectorCorners(ProjectorFiducials, Detected, CameraTarget, Out, Reason);
		double MaxCornerError = 0.0;
		for (int Index = 0; Index < 4; ++Index)
		{
			MaxCornerError = std::max(MaxCornerError, Distance(Out[Index], TruthProjector[Index]));
		}
		std::printf("     solve=%d reason='%s' max corner error %.5f\n", Solved ? 1 : 0, Reason.c_str(), MaxCornerError);
		Expect(Solved && MaxCornerError < 0.01, "recovered projector corners within 1%");

		// Target beyond the projector frame on every side, yet fully visible to the camera, so only the
		// projector range check can reject it.
		const Vec2 FarProjector[4] = {{-0.15, -0.1}, {1.15, -0.1}, {1.15, 1.1}, {-0.15, 1.1}};
		Vec2 FarCamera[4];
		bool FarInFrame = true;
		for (int Index = 0; Index < 4; ++Index)
		{
			Apply(S.ProjectorToCamera, FarProjector[Index], FarCamera[Index]);
			FarInFrame = FarInFrame && InUnitFrame(FarCamera[Index]);
		}
		Expect(FarInFrame, "far target is visible to the camera");
		Expect(!SolveProjectorCorners(ProjectorFiducials, Detected, FarCamera, Out, Reason) && Reason == OutsideProjector, "rejects target outside projector range");
		std::printf("     reason='%s'\n", Reason.c_str());

		// Target so large that it also leaves the camera frame.
		const Vec2 HugeProjector[4] = {{-0.4, -0.3}, {1.3, -0.2}, {1.2, 1.3}, {-0.3, 1.2}};
		Vec2 HugeCamera[4];
		for (int Index = 0; Index < 4; ++Index)
		{
			Apply(S.ProjectorToCamera, HugeProjector[Index], HugeCamera[Index]);
		}
		Expect(!SolveProjectorCorners(ProjectorFiducials, Detected, HugeCamera, Out, Reason) && Reason == "camera target outside camera frame", "rejects target outside camera frame");

		// Counter-clockwise target (mirrored marking order).
		Vec2 Reversed[4] = {CameraTarget[1], CameraTarget[0], CameraTarget[3], CameraTarget[2]};
		Expect(!SolveProjectorCorners(ProjectorFiducials, Detected, Reversed, Out, Reason), "rejects counter-clockwise target");

		// Self-intersecting (bow-tie) target.
		Vec2 BowTie[4] = {CameraTarget[0], CameraTarget[2], CameraTarget[1], CameraTarget[3]};
		Expect(!SolveProjectorCorners(ProjectorFiducials, Detected, BowTie, Out, Reason), "rejects self-intersecting target");

		// Detections collapsed into a tiny cluster (e.g. camera pointed elsewhere).
		Vec2 Tiny[4] = {{0.5, 0.5}, {0.53, 0.5}, {0.53, 0.53}, {0.5, 0.53}};
		Expect(!SolveProjectorCorners(ProjectorFiducials, Tiny, CameraTarget, Out, Reason), "rejects tiny fiducial quad");

		// Swapped detections produce a folded quad.
		Vec2 Swapped[4] = {Detected[0], Detected[2], Detected[1], Detected[3]};
		Expect(!SolveProjectorCorners(ProjectorFiducials, Swapped, CameraTarget, Out, Reason), "rejects folded fiducial quad");
	}

	// World space in metres: X right, Y down, Z away from the devices. The wall is the plane Z = 0.
	struct Vec3
	{
		double X = 0.0;
		double Y = 0.0;
		double Z = 0.0;
	};

	Vec3 CrossProduct(const Vec3& A, const Vec3& B)
	{
		return Vec3{A.Y * B.Z - A.Z * B.Y, A.Z * B.X - A.X * B.Z, A.X * B.Y - A.Y * B.X};
	}

	double Dot(const Vec3& A, const Vec3& B)
	{
		return A.X * B.X + A.Y * B.Y + A.Z * B.Z;
	}

	Vec3 Normalized(const Vec3& V)
	{
		const double Length = std::sqrt(Dot(V, V));
		return Vec3{V.X / Length, V.Y / Length, V.Z / Length};
	}

	// A 16:9 pinhole device. It models the projector and the camera without using any homography,
	// so the expected values below are independent of the code under test.
	struct Pinhole
	{
		Vec3 Position;
		Vec3 Forward;
		Vec3 Right;
		Vec3 Down;
		double FocalX = 1.0;
		double FocalY = 1.0;

		Pinhole(const Vec3& InPosition, const Vec3& LookAt, double HorizontalFovDegrees)
			: Position(InPosition)
		{
			Forward = Normalized(Vec3{LookAt.X - Position.X, LookAt.Y - Position.Y, LookAt.Z - Position.Z});
			Right = Normalized(CrossProduct(Vec3{0.0, 1.0, 0.0}, Forward));
			Down = CrossProduct(Forward, Right);
			FocalX = 0.5 / std::tan(HorizontalFovDegrees * std::acos(-1.0) / 360.0);
			FocalY = FocalX * 16.0 / 9.0;
		}

		// Normalized image position of a wall point given in metres.
		Vec2 Project(const Vec2& Wall) const
		{
			const Vec3 Ray{Wall.X - Position.X, Wall.Y - Position.Y, -Position.Z};
			const double Depth = Dot(Ray, Forward);
			return Vec2{0.5 + FocalX * Dot(Ray, Right) / Depth, 0.5 + FocalY * Dot(Ray, Down) / Depth};
		}

		// Wall point in metres hit by the ray through a normalized image position.
		Vec2 HitWall(const Vec2& Image) const
		{
			const double A = (Image.X - 0.5) / FocalX;
			const double B = (Image.Y - 0.5) / FocalY;
			const Vec3 Ray{Forward.X + A * Right.X + B * Down.X, Forward.Y + A * Right.Y + B * Down.Y, Forward.Z + A * Right.Z + B * Down.Z};
			const double T = -Position.Z / Ray.Z;
			return Vec2{Position.X + T * Ray.X, Position.Y + T * Ray.Y};
		}
	};

	double MaxDistance(const Vec2 A[4], const Vec2 B[4])
	{
		double Result = 0.0;
		for (int Index = 0; Index < 4; ++Index)
		{
			Result = std::max(Result, Distance(A[Index], B[Index]));
		}
		return Result;
	}

	// Projector low and left, camera high and right, both aimed obliquely at the same wall. The operator
	// marks a rectangular 2.3 m x 1.15 m panel in the camera view.
	void TestPerspectiveWall()
	{
		const Pinhole Projector(Vec3{-1.5, 0.8, -5.0}, Vec3{0.0, 0.0, 0.0}, 40.0);
		const Pinhole Camera(Vec3{2.0, -0.6, -6.0}, Vec3{0.1, 0.1, 0.0}, 70.0);

		const Vec2 Panel[4] = {{-1.2, -0.6}, {1.1, -0.6}, {1.1, 0.55}, {-1.2, 0.55}};
		Vec2 CameraFiducials[4];
		Vec2 CameraTarget[4];
		Vec2 Expected[4];
		bool Visible = true;
		for (int Index = 0; Index < 4; ++Index)
		{
			CameraFiducials[Index] = Camera.Project(Projector.HitWall(ProjectorFiducials[Index]));
			CameraTarget[Index] = Camera.Project(Panel[Index]);
			Expected[Index] = Projector.Project(Panel[Index]);
			Visible = Visible && InUnitFrame(CameraFiducials[Index]) && InUnitFrame(CameraTarget[Index]) && InUnitFrame(Expected[Index]);
		}
		Expect(Visible, "perspective wall: panel and fiducials visible to both devices");

		// An affine view would keep the panel a parallelogram, whose diagonals share a midpoint.
		const Vec2 DiagonalGap = {Expected[0].X + Expected[2].X - Expected[1].X - Expected[3].X, Expected[0].Y + Expected[2].Y - Expected[1].Y - Expected[3].Y};
		Expect(std::hypot(DiagonalGap.X, DiagonalGap.Y) > 0.05, "perspective wall: panel is strongly keystoned");

		Vec2 Out[4];
		std::string Reason;
		const bool SolvedExact = SolveProjectorCorners(ProjectorFiducials, CameraFiducials, CameraTarget, Out, Reason);
		Expect(SolvedExact && MaxDistance(Out, Expected) < 1e-9, "perspective wall: exact detections recover the panel");

		// Push each corner outside the projector frame in turn while the camera still sees it.
		const Vec2 OutsideCorners[4] = {{-0.1, -0.1}, {1.1, -0.1}, {1.1, 1.1}, {-0.1, 1.1}};
		bool OutsideVisible = true;
		bool OutsideRejected = true;
		for (int Corner = 0; Corner < 4; ++Corner)
		{
			Vec2 Target[4] = {CameraTarget[0], CameraTarget[1], CameraTarget[2], CameraTarget[3]};
			Target[Corner] = Camera.Project(Projector.HitWall(OutsideCorners[Corner]));
			OutsideVisible = OutsideVisible && InUnitFrame(Target[Corner]);
			const bool Solved = SolveProjectorCorners(ProjectorFiducials, CameraFiducials, Target, Out, Reason);
			OutsideRejected = OutsideRejected && !Solved && Reason == OutsideProjector;
		}
		Expect(OutsideVisible, "perspective wall: outside corners visible to the camera");
		Expect(OutsideRejected, "perspective wall: rejects any single corner outside projector range");

		// A 1% overshoot is within tolerance and clamps to the projector edge.
		Vec2 NearTarget[4] = {CameraTarget[0], CameraTarget[1], CameraTarget[2], CameraTarget[3]};
		NearTarget[2] = Camera.Project(Projector.HitWall(Vec2{1.01, 1.01}));
		const Vec2 NearExpected[4] = {Expected[0], Expected[1], {1.0, 1.0}, Expected[3]};
		const bool SolvedNear = SolveProjectorCorners(ProjectorFiducials, CameraFiducials, NearTarget, Out, Reason);
		Expect(SolvedNear && MaxDistance(Out, NearExpected) < 1e-9, "perspective wall: clamps a corner within range tolerance");

		// Repeat the solve from fiducials detected in noisy rendered frames.
		const Vec2 FrameCorners[4] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
		Vec2 FrameInCamera[4];
		for (int Index = 0; Index < 4; ++Index)
		{
			FrameInCamera[Index] = Camera.Project(Projector.HitWall(FrameCorners[Index]));
		}
		Scene S;
		Expect(SolveHomography(FrameCorners, FrameInCamera, S.ProjectorToCamera), "perspective wall: render transform solves");

		std::mt19937 Rng(4321);
		const std::vector<float> Baseline = Render(S, {}, Rng);
		Vec2 Detected[4];
		bool AllDetected = true;
		for (int F = 0; F < 4; ++F)
		{
			const std::vector<float> Lit = Render(S, {F}, Rng);
			const BlobResult Blob = DetectBlob(Baseline.data(), Lit.data(), S.Width, S.Height);
			AllDetected = AllDetected && Blob.Ok;
			Detected[F] = Blob.Center;
		}
		Expect(AllDetected, "perspective wall: all four fiducials detected");
		const bool SolvedDetected = SolveProjectorCorners(ProjectorFiducials, Detected, CameraTarget, Out, Reason);
		const double DetectedError = MaxDistance(Out, Expected);
		std::printf("     solve=%d reason='%s' max corner error %.5f\n", SolvedDetected ? 1 : 0, Reason.c_str(), DetectedError);
		Expect(SolvedDetected && DetectedError < 0.005, "perspective wall: detected fiducials recover the panel within 0.5%");
	}

	void TestDetectionRejections()
	{
		std::mt19937 Rng(99);
		Scene S;
		S.ProjectorToCamera = MakeProjectorToCamera();
		const std::vector<float> Baseline = Render(S, {}, Rng);

		const std::vector<float> Nothing = Render(S, {}, Rng);
		Expect(!DetectBlob(Baseline.data(), Nothing.data(), S.Width, S.Height).Ok, "rejects frame with no fiducial");

		const std::vector<float> Two = Render(S, {0, 2}, Rng);
		Expect(!DetectBlob(Baseline.data(), Two.data(), S.Width, S.Height).Ok, "rejects two equal fiducials (ambiguous)");

		const std::vector<float> Exposure = Render(S, {}, Rng, 60.0);
		Expect(!DetectBlob(Baseline.data(), Exposure.data(), S.Width, S.Height).Ok, "rejects global exposure shift");

		Scene Dim = S;
		Dim.Brightness = 10.0;
		Dim.NoiseSigma = 4.0;
		const std::vector<float> DimBaseline = Render(Dim, {}, Rng);
		const std::vector<float> DimLit = Render(Dim, {1}, Rng);
		Expect(!DetectBlob(DimBaseline.data(), DimLit.data(), Dim.Width, Dim.Height).Ok, "rejects weak fiducial");

		Scene Faint = S;
		Faint.Brightness = 45.0;
		const std::vector<float> FaintLit = Render(Faint, {3}, Rng);
		Expect(DetectBlob(Baseline.data(), FaintLit.data(), S.Width, S.Height).Ok, "accepts faint but clear fiducial");
	}
}

int main()
{
	TestHomographyRoundTrip();
	TestFullPipeline();
	TestPerspectiveWall();
	TestDetectionRejections();
	std::printf("%s (%d failure%s)\n", Failures == 0 ? "ALL PASSED" : "FAILED", Failures, Failures == 1 ? "" : "s");
	return Failures == 0 ? EXIT_SUCCESS : EXIT_FAILURE;
}
