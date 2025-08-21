const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const { v1: uuidv1 } = require('uuid');
const path = require('path');

// AWS configuration from environment variables
const awsConfig = {
    region: process.env.REGION,
    credentials: {
        accessKeyId: process.env.ACCESS_KEY_ID,
        secretAccessKey: process.env.SECRET_ACCESS_KEY
    },
    // Standard retry configuration
    maxAttempts: 3
};

// Create S3 client instance with simple configuration
const s3Client = new S3Client(awsConfig);

// Bucket name from environment variables
const BUCKET_NAME = process.env.BUCKET;

// Allowed file types for validation
const ALLOWED_FILE_TYPES = ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.pdf', '.doc', '.docx'];
const ALLOWED_VIDEO_FILE_TYPES = ['.mp4', '.mov', '.avi', '.wmv', '.flv', '.mkv', '.webm'];
// Max file size (5MB for images, 250MB for videos)
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_VIDEO_FILE_SIZE = 250 * 1024 * 1024;

/**
 * Validates a file for upload
 * @param {Object} file - The file to validate
 * @returns {Object} Validation result
 */
function validateFile(file) {
    const extension = path.extname(file.originalname).toLowerCase();
    const isValidType = ALLOWED_FILE_TYPES.includes(extension);
    const isValidSize = file.size <= MAX_FILE_SIZE;

    return {
        valid: isValidType && isValidSize,
        errors: !isValidType ? ['Invalid file type'] : (!isValidSize ? ['File size exceeds limit'] : [])
    };
}

/**
 * Validates a video file for upload
 * @param {Object} file - The video file to validate
 * @returns {Object} Validation result
 */
function validateVideoFile(file) {
    const extension = path.extname(file.originalname).toLowerCase();
    const isValidType = ALLOWED_VIDEO_FILE_TYPES.includes(extension);
    const isValidSize = file.size <= MAX_VIDEO_FILE_SIZE;

    return {
        valid: isValidType && isValidSize,
        errors: !isValidType ? ['Invalid video format'] : (!isValidSize ? ['Video size exceeds limit (250MB max)'] : [])
    };
}

/**
 * Constructs the S3 URL for an uploaded file
 * @param {String} key - The object key in S3
 * @returns {String} The complete S3 URL
 */
function getS3Url(key) {
    return `https://${BUCKET_NAME}.s3.${awsConfig.region}.amazonaws.com/${key}`;
}

/**
 * Uploads a single file to S3
 * @param {Object} req - Express request object with file
 * @param {String} folder - Optional folder path
 * @returns {Promise<Object>} Upload result
 */
async function doUpload(req, folder = null) {
    try {
        // Check AWS credentials and config
        if (!process.env.REGION || !process.env.BUCKET || !process.env.ACCESS_KEY_ID || !process.env.SECRET_ACCESS_KEY) {
            console.error("Missing AWS environment variables", {
                region: !!process.env.REGION,
                bucket: !!process.env.BUCKET,
                accessKey: !!process.env.ACCESS_KEY_ID,
                secretKey: !!process.env.SECRET_ACCESS_KEY
            });
            
            return { 
                status: false, 
                message: 'AWS configuration is incomplete. Check environment variables.',
                errors: ['Missing AWS environment variables']
            };
        }

        if (!req.file) {
            return { 
                status: false, 
                message: 'No file provided' 
            };
        }

        // Validate file
        const validation = validateFile(req.file);
        if (!validation.valid) {
            return {
                status: false,
                message: 'File validation failed',
                errors: validation.errors
            };
        }

        const uni = uuidv1();
        const fileExtension = path.extname(req.file.originalname).toLowerCase();
        
        // Set the key (filename) based on folder
        const key = folder 
            ? `${folder}/${uni}${fileExtension}` 
            : `${uni}${fileExtension}`;

        // Log upload attempt
        console.log(`Attempting to upload file to S3: ${key}`);
        console.log(`Bucket: ${BUCKET_NAME}, Region: ${process.env.REGION}`);
        
        // Set up the upload parameters with content type detection
        const params = {
            Bucket: BUCKET_NAME,
            Key: key,
            Body: req.file.buffer,
            ContentType: req.file.mimetype,
            CacheControl: 'max-age=31536000', // Cache for 1 year
        };

        // Upload to S3
        const command = new PutObjectCommand(params);
        console.log("Sending S3 command...");
        const s3Response = await s3Client.send(command);
        console.log("S3 upload successful");

        // Construct the file URL
        const fileUrl = getS3Url(key);
        console.log(`File URL: ${fileUrl}`);

        return {
            status: true,
            originalname: req.file.originalname,
            url: fileUrl,
            data: {
                url: fileUrl,
                s3Response
            }
        };
    } catch (error) {
        console.error("Error uploading file to S3:", error);
        // Create a more detailed error response
        return {
            status: false,
            message: 'Failed to upload file to S3',
            error: error.message,
            errors: ['S3 upload error', error.message],
            stack: error.stack
        };
    }
}

/**
 * Uploads multiple files to S3 with parallel processing
 * @param {Object} req - Express request object with files
 * @param {String} folder - Optional folder path
 * @returns {Promise<Object>} Upload results
 */
async function multipleUpload(req, folder = null) {
    try {
        const files = req.files;
        const result = { 
            status: true, 
            data: [],
            invalidFiles: []
        };
        
        // If no files provided, return empty data array
        if (!files || files.length === 0) {
            return result;
        }
        
        // Validate files first
        const validFiles = [];
        
        for (const file of files) {
            const validation = validateFile(file);
            if (!validation.valid) {
                result.invalidFiles.push({
                    filename: file.originalname,
                    errors: validation.errors
                });
            } else {
                validFiles.push(file);
            }
        }
        
        // Process uploads in parallel for better performance
        const uploadPromises = validFiles.map(async (file) => {
            try {
                const uni = uuidv1();
                const fileExtension = path.extname(file.originalname).toLowerCase();
                
                // Set the key (filename) based on folder
                const key = folder 
                    ? `${folder}/${uni}${fileExtension}` 
                    : `${uni}${fileExtension}`;

                // Set up the upload parameters with proper content type and caching
                const params = {
                    Bucket: BUCKET_NAME,
                    Key: key,
                    Body: file.buffer,
                    ContentType: file.mimetype,
                    CacheControl: 'max-age=31536000', // Cache for 1 year
                };

                // Upload to S3
                const command = new PutObjectCommand(params);
                const s3Response = await s3Client.send(command);
                
                // Construct the file URL
                const fileUrl = getS3Url(key);
                
                return {
                    success: true,
                    originalname: file.originalname,
                    url: fileUrl,
                    data: s3Response
                };
            } catch (uploadError) {
                console.error(`Error uploading file ${file.originalname}:`, uploadError);
                return {
                    success: false,
                    filename: file.originalname,
                    errors: ['Failed to upload to S3']
                };
            }
        });
        
        // Wait for all uploads to complete
        const uploadResults = await Promise.all(uploadPromises);
        
        // Process results
        uploadResults.forEach(res => {
            if (res.success) {
                result.data.push({
                    originalname: res.originalname,
                    url: res.url,
                    data: res.data
                });
            } else {
                result.invalidFiles.push({
                    filename: res.filename,
                    errors: res.errors
                });
            }
        });

        // If no successful uploads and we have invalid files, mark as failed
        if (result.data.length === 0 && result.invalidFiles.length > 0) {
            result.status = false;
            result.message = 'All file uploads failed';
        }

        return result;
    } catch (error) {
        console.error("Error in multiple file upload:", error);
        return {
            status: false,
            message: 'Failed to process file uploads',
            error: error.message
        };
    }
}

/**
 * Uploads a video file to S3
 * @param {Object} req - Express request object with file
 * @param {String} folder - Optional folder path
 * @returns {Promise<Object>} Upload result
 */
async function uploadVideo(req, folder = 'videos') {
    try {
        // Check AWS credentials and config
        if (!process.env.REGION || !process.env.BUCKET || !process.env.ACCESS_KEY_ID || !process.env.SECRET_ACCESS_KEY) {
            console.error("Missing AWS environment variables");
            
            return { 
                status: false, 
                message: 'AWS configuration is incomplete. Check environment variables.',
                errors: ['Missing AWS environment variables']
            };
        }

        if (!req.file) {
            return { 
                status: false, 
                message: 'No video file provided' 
            };
        }

        // Validate video file
        const validation = validateVideoFile(req.file);
        if (!validation.valid) {
            return {
                status: false,
                message: 'Video validation failed',
                errors: validation.errors
            };
        }

        const uni = uuidv1();
        const fileExtension = path.extname(req.file.originalname).toLowerCase();
        
        // Set the key (filename) with folder path
        const key = `${folder}/${uni}${fileExtension}`;

        // Log upload attempt
        console.log(`Attempting to upload video to S3: ${key}`);
        
        // Set up the upload parameters with content type detection
        const params = {
            Bucket: BUCKET_NAME,
            Key: key,
            Body: req.file.buffer,
            ContentType: req.file.mimetype,
            CacheControl: 'max-age=31536000', // Cache for 1 year
        };

        // Upload to S3
        const command = new PutObjectCommand(params);
        console.log("Sending S3 command for video upload...");
        const s3Response = await s3Client.send(command);
        console.log("S3 video upload successful");

        // Construct the file URL
        const fileUrl = getS3Url(key);
        console.log(`Video URL: ${fileUrl}`);

        return {
            status: true,
            originalname: req.file.originalname,
            url: fileUrl,
            data: {
                url: fileUrl,
                s3Response
            }
        };
    } catch (error) {
        console.error("Error uploading video to S3:", error);
        return {
            status: false,
            message: 'Failed to upload video to S3',
            error: error.message,
            errors: ['S3 upload error', error.message],
            stack: error.stack
        };
    }
}

module.exports = {
    doUpload,
    multipleUpload,
    validateFile,
    validateVideoFile,
    uploadVideo
};