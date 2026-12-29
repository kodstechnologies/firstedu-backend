import multer from 'multer';
import { ApiError } from './ApiError.js';

const storage = multer.memoryStorage();

const fileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/png', 'application/pdf'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Only JPEG, PNG, and PDF files are allowed'), false);
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB limit
});

// PDF-only upload for courses (larger file size)
const pdfFileFilter = (req, file, cb) => {
  if (file.mimetype === "application/pdf") {
    cb(null, true);
  } else {
    cb(new Error("Only PDF files are allowed"), false);
  }
};

export const uploadPDF = multer({
  storage,
  fileFilter: pdfFileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB limit for PDFs
});

const imageFileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Only JPEG, PNG, and WEBP image files are allowed'), false);
  }
};

export const uploadImage = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit for images
});

/** Any image fields (e.g. questionImage_0, questionImage_1, or repeated questionImages) */
export const uploadAnyImages = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 10 * 1024 * 1024 },
}).any();

const aiPaperImageUpload = multer({
  storage,
  fileFilter: imageFileFilter,
  limits: { fileSize: 10 * 1024 * 1024, files: 40 },
}).any();

/** AI paper images: question, passage, and option_<index> fields. */
export const uploadAiPaperImages = (req, res, next) =>
  aiPaperImageUpload(req, res, (err) => {
    if (!err) return next();
    const message =
      err.code === "LIMIT_FILE_SIZE"
        ? "Each image must be 10 MB or smaller"
        : err.message || "Image upload failed";
    return next(new ApiError(400, message));
  });

// Combined file filter for PDF and images (for teacher signup with resume and profileImage)
const pdfAndImageFileFilter = (req, file, cb) => {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp', 'application/pdf'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Only PDF and Image files (JPEG/PNG/WEBP) are allowed'), false);
  }
};

export const uploadPDFAndImage = multer({
  storage,
  fileFilter: pdfAndImageFileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB limit
});

// Video file filter
const imageAndVideoFileFilter = (req, file, cb) => {
  const allowedTypes = [
    // Images
    "image/jpeg",
    "image/png",
    "image/jpg",
    "image/webp",

    // Videos
    "video/mp4",
    "video/mpeg",
    "video/quicktime",
    "video/x-msvideo",
    "video/webm",
    "video/x-ms-wmv",
    "video/3gpp",
  ];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Only image (JPEG, PNG, WEBP) and video (MP4, MOV, AVI, WEBM, etc.) files are allowed"
      ),
      false
    );
  }
};

export const uploadSuccessStory = multer({
  storage,
  fileFilter: imageAndVideoFileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});

// Live Competition Content Filter
const liveCompetitionFileFilter = (req, file, cb) => {
  const allowedTypes = [
    // Documents
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document", // docx
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // xlsx
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation", // pptx
    // Images
    "image/jpeg",
    "image/png",
    "image/jpg",
    "image/webp",
    // Videos
    "video/mp4",
    "video/mpeg",
    "video/quicktime",
    "video/x-msvideo",
    "video/webm",
    "video/x-ms-wmv",
    "video/3gpp",
    // Audio
    "audio/mpeg",
    "audio/mp3",
    "audio/wav",
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
    "audio/x-wav",
  ];

  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        "Invalid file type. Allowed types: PDF, DOCX, XLSX, PPTX, Images, MP4, MP3, WAV, etc."
      ),
      false
    );
  }
};

export const uploadLiveCompetitionContent = multer({
  storage,
  fileFilter: liveCompetitionFileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
});


// Course: image = cover/thumbnail only; pdf / moduleFiles_* = any study material file type
const courseImageTypes = ["image/jpeg", "image/png", "image/jpg", "image/webp"];

const courseUploadFileFilter = (req, file, cb) => {
  const field = file.fieldname;
  if (field === "image") {
    if (courseImageTypes.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error("Course image must be JPEG, PNG, or WEBP"), false);
  }
  if (field === "pdf" || field.startsWith("moduleFiles_")) {
    return cb(null, true);
  }
  cb(new Error("Unexpected field"), false);
};

export const uploadCourseMaterial = multer({
  storage,
  fileFilter: courseUploadFileFilter,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB
}).any();

// Blog: image = cover/thumbnail; document = PDF/DOC attachment
const blogFileFilter = (req, file, cb) => {
  const field = file.fieldname;
  if (field === 'image') {
    const allowedImages = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
    if (allowedImages.includes(file.mimetype)) return cb(null, true);
    return cb(new Error('Blog cover must be JPEG, PNG, or WEBP'), false);
  }
  if (field === 'document') {
    const allowedDocs = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];
    if (allowedDocs.includes(file.mimetype)) return cb(null, true);
    return cb(new Error('Blog document must be a PDF or Word document'), false);
  }
  cb(new Error('Unexpected field'), false);
};

export const uploadBlogContent = multer({
  storage,
  fileFilter: blogFileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});
