const { doUpload, multipleUpload } = require('../../service/s3');
const path = require('path');

/**
 * Upload a single image to S3
 * @param {Object} req - Express request object with file attached via multer
 * @param {Object} res - Express response object
 * @returns {Object} - Response with URL of uploaded image
 */
const uploadImage = async (req, res) => {
    try {
        // Debug logs for environment variables
        console.log("Environment check:");
        console.log(`- REGION exists: ${!!process.env.REGION}`);
        console.log(`- BUCKET exists: ${!!process.env.BUCKET}`);
        console.log(`- ACCESS_KEY_ID exists: ${!!process.env.ACCESS_KEY_ID}`);
        console.log(`- SECRET_ACCESS_KEY exists: ${!!process.env.SECRET_ACCESS_KEY}`);
        
        // Check if file exists
        if (!req.file) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: 'No image file provided'
            });
        }

        // Validate file type
        const fileExt = path.extname(req.file.originalname).toLowerCase();
        const allowedImageTypes = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
        
        if (!allowedImageTypes.includes(fileExt)) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: 'Invalid file type. Only images (jpg, jpeg, png, gif, webp) are allowed'
            });
        }

        // Upload to S3 with 'images' folder
        const result = await doUpload(req, 'images');
        
        console.log("S3 upload result:", JSON.stringify(result));

        if (!result.status) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: result.message || 'Failed to upload image',
                errors: result.errors || 'Unknown error'
            });
        }

        // Return success with image URL
        return res.status(200).json({
            status: 200,
            success: true,
            message: 'Image uploaded successfully',
            data: {
                url: result.url,
                originalName: result.originalname
            }
        });
    } catch (error) {
        console.error('Error in image upload controller:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: 'Failed to upload image',
            error: error.message
        });
    }
};

/**
 * Upload multiple images to S3
 * @param {Object} req - Express request object with files attached via multer
 * @param {Object} res - Express response object
 * @returns {Object} - Response with URLs of uploaded images
 */
const uploadMultipleImages = async (req, res) => {
    try {
        // Check if files exist
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: 'No image files provided'
            });
        }

        // Upload to S3 with 'images' folder
        const result = await multipleUpload(req, 'images');

        if (!result.status) {
            return res.status(400).json({
                status: 400,
                success: false,
                message: result.message || 'Failed to upload images',
                invalidFiles: result.invalidFiles
            });
        }

        // Return success with image URLs
        return res.status(200).json({
            status: 200,
            success: true,
            message: 'Images uploaded successfully',
            data: result.data.map(file => ({
                url: file.url,
                originalName: file.originalname
            })),
            invalidFiles: result.invalidFiles || []
        });
    } catch (error) {
        console.error('Error in multiple image upload controller:', error);
        return res.status(500).json({
            status: 500,
            success: false,
            message: 'Failed to upload images',
            error: error.message
        });
    }
};

const { uploadVideo } = require("../../service/s3");

/**
 * Upload a video to S3 and return the URL
 * This is a standalone API that only handles the file upload
 */
const uploadVideoToS3 = async (req, res) => {
    try {
        // Check if user is authenticated
        if (!req.user || !req.user._id) {
            return res.status(401).json({
                status: 401,
                message: "Authentication required"
            });
        }

        // Upload video to S3
        const result = await uploadVideo(req);
        if (!result.status) {
            return res.status(400).json({
                status: 400,
                message: "Failed to upload video",
                errors: result.errors
            });
        }

        // Return the URL and file information
        return res.status(200).json({
            status: 200,
            message: "Video uploaded successfully",
            data: {
                videoUrl: result.url,
                originalName: result.originalname,
                contentType: req.file ? req.file.mimetype : null
            }
        });
    } catch (error) {
        console.error("Error uploading video to S3:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to upload video",
            error: error.message
        });
    }
};

module.exports = {
    uploadImage,
    uploadMultipleImages,
    uploadVideoToS3
}; 