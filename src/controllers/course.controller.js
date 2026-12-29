import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import courseValidator from "../validation/course.validator.js";
import courseService from "../services/course.service.js";

export const createCourse = asyncHandler(async (req, res) => {
  // Validate text fields (file validation is handled by multer)

  const { error, value } = courseValidator.createCourse.validate(req.body);

  if (error) {
    throw new ApiError(
      400,
      "Validation Error",
      error.details.map((x) => x.message)
    );
  }

  const files = req.files || {};
  const isCertification =
    value.isCertification === true || value.isCertification === "true";
  const hasGlobalStudyMaterial = Array.isArray(files)
    ? files.some((file) => file.fieldname === "pdf")
    : Boolean(files.pdf?.length);
  if (!isCertification && !hasGlobalStudyMaterial) {
    throw new ApiError(
      400,
      "At least one study material file is required (PDF, Excel, Word, PowerPoint, image, video, audio, etc.). Use field 'pdf'."
    );
  }

  const course = await courseService.createCourse(value, req.user._id, files);

  return res
    .status(201)
    .json(ApiResponse.success(course, "Course created successfully"));
});

export const getCourses = asyncHandler(async (req, res) => {
  const {
    page,
    limit,
    search,
    isPublished,
    isCertification,
    sortBy,
    sortOrder,
  } = req.query;

  const result = await courseService.getCourses({
    page,
    limit,
    search,
    isPublished,
    isCertification,
    sortBy,
    sortOrder,
  });

  return res
    .status(200)
    .json(
      ApiResponse.success(
        result.courses,
        "Courses fetched successfully",
        result.pagination
      )
    );
});

export const getCourseById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const course = await courseService.getCourseById(id);

  return res
    .status(200)
    .json(ApiResponse.success(course, "Course fetched successfully"));
});

export const updateCourse = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { error, value } = courseValidator.updateCourse.validate(req.body);

  if (error) {
    throw new ApiError(
      400,
      "Validation Error",
      error.details.map((x) => x.message)
    );
  }

  const files = req.files || {};
  const updated = await courseService.updateCourse(id, value, files);

  return res
    .status(200)
    .json(ApiResponse.success(updated, "Course updated successfully"));
});

export const deleteCourse = asyncHandler(async (req, res) => {
  const { id } = req.params;

  await courseService.deleteCourse(id);

  return res
    .status(200)
    .json(ApiResponse.success(null, "Course deleted successfully"));
});

export default {
  createCourse,
  getCourses,
  getCourseById,
  updateCourse,
  deleteCourse,
};


