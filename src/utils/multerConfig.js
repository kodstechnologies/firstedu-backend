import multer from 'multer';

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


// Course: image = cover/thumbnail only; pdf / moduleFiles_* = study material (PDF, Office docs, Excel, PPT, text, images, video, audio, etc.)
const courseImageTypes = ["image/jpeg", "image/png", "image/jpg", "image/webp"];
const courseStudyMaterialTypes = [
  "application/pdf",
  // Word / Docs
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/rtf",
  "text/rtf",
  "text/plain",
  // Excel / Spreadsheets
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/csv",
  "application/csv",
  // PowerPoint
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  // Archives & generic
  "application/zip",
  "application/x-zip-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/octet-stream",
  // Images
  "image/jpeg",
  "image/png",
  "image/jpg",
  "image/webp",
  "image/gif",
  // Video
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
  "audio/aac",
  "audio/x-m4a",
];

const courseStudyMaterialExtensions = /\.(pdf|doc|docx|xls|xlsx|csv|ppt|pptx|txt|rtf|zip|rar|jpe?g|png|webp|gif|mp4|mpeg|mov|avi|webm|wmv|3gp|mp3|wav|ogg|m4a|aac)$/i;

const isAllowedCourseStudyMaterial = (file) => {
  if (!file) return false;
  if (
    file.mimetype?.startsWith("video/") ||
    file.mimetype?.startsWith("audio/") ||
    file.mimetype?.startsWith("image/")
  ) {
    return true;
  }
  if (courseStudyMaterialTypes.includes(file.mimetype)) {
    // For generic octet-stream, still verify extension is a safe supported study material
    if (file.mimetype === "application/octet-stream") {
      return courseStudyMaterialExtensions.test(file.originalname || "");
    }
    return true;
  }
  return courseStudyMaterialExtensions.test(file.originalname || "");
};

const courseUploadFileFilter = (req, file, cb) => {
  const field = file.fieldname;
  if (field === "image") {
    if (courseImageTypes.includes(file.mimetype)) {
      return cb(null, true);
    }
    return cb(new Error("Course image must be JPEG, PNG, or WEBP"), false);
  }
  if (field === "pdf") {
    if (isAllowedCourseStudyMaterial(file)) {
      return cb(null, true);
    }
    return cb(
      new Error(
        "Unsupported study material file type. Allowed: PDF, Excel, Word, PowerPoint, Text, Images, Video, Audio, or ZIP."
      ),
      false
    );
  }
  if (field.startsWith("moduleFiles_")) {
    if (isAllowedCourseStudyMaterial(file)) {
      return cb(null, true);
    }
    return cb(
      new Error(
        "Unsupported module file type. Allowed: PDF, Excel, Word, PowerPoint, Text, Images, Video, Audio, or ZIP."
      ),
      false
    );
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
