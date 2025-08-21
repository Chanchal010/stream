const User = require("../../../Models/auth/user/user.model")
const jwt = require("jsonwebtoken")
const mongoose = require("mongoose")
const Category = require("../../../Models/category/category.model")
const Stream = require("../../../Models/stream/stream.model")
const { doUpload, multipleUpload } = require("../../../service/s3")
const Following = require("../../../Models/auth/user/following.model");

// Get user data by token
const getTokenData = async (token) => {
    try {
        // Verify token first
        const decoded = jwt.verify(token, process.env.USER_ACCESS_TOKEN_SECRET);
        if (!decoded || !decoded.id) {
            return null;
        }

        // Find user by ID
        const userData = await User.findById(decoded.id).exec();
        return userData;
    } catch (error) {
        console.error("Token validation error:", error.message);
        return null;
    }
};

// Generate JWT token for a user
const generateToken = (user) => {
    return jwt.sign(
        { id: user._id, email: user.email },
        process.env.USER_ACCESS_TOKEN_SECRET,
        { expiresIn: '30d' }
    );
};

// Verify JWT token
const verifyToken = (token) => {
    try {
        return jwt.verify(token, process.env.USER_ACCESS_TOKEN_SECRET);
    } catch (error) {
        return null;
    }
};

const registerUser = async (req, res) => {
    try {
        const { username, email, password, firebaseDeviceToken } = req.body;

        if (!username || !email || !password) {
            return res.status(400).json({
                status: 400,
                message: "All fields are required"
            });
        }

        const existedUser = await User.findOne({ email });
        if (existedUser) {
            return res.status(400).json({
                status: 400,
                message: "User already exists"
            });
        }

        // Create user - password hashing is handled by the model
        const user = await User.create({
            username,
            email,
            password,
            firebaseDeviceToken: firebaseDeviceToken || null
        });

        // Generate token for the new user
        const token = generateToken(user);

        // Save token to user
        user.token = token;
        await user.save();

        const createdUser = await User.findById(user._id)
            .select("-password -originalPassword");

        return res
            .status(201)
            .json({
                status: 201,
                message: "User created successfully",
                data: {
                    ...createdUser.toObject(),
                    token
                }
            });

    } catch (error) {
        console.error("Registration error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to register user",
            error: error.message
        });
    }
}


const loginUser = async (req, res) => {
    try {
        const { email, password, firebaseDeviceToken } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                status: 400,
                message: "Email and password are required"
            });
        }

        // Find user with email
        const user = await User.findOne({ email });
        if (!user) {
            return res.status(401).json({
                status: 401,
                message: "Invalid credentials"
            });
        }

        // Verify password using the model's comparePassword method
        const isPasswordValid = await user.comparePassword(password);
        if (!isPasswordValid) {
            return res.status(401).json({
                status: 401,
                message: "Invalid credentials"
            });
        }

        // Update last login timestamp
        user.lastLogin = new Date();

        // Update FCM token if provided
        if (firebaseDeviceToken) {
            user.firebaseDeviceToken = firebaseDeviceToken;
        }

        // Verify existing token or generate new one
        let token = user.token;
        if (!token || !verifyToken(token)) {
            // Token doesn't exist or is invalid, generate a new one
            token = generateToken(user);
            user.token = token;
        }

        await user.save();

        // Get user data without sensitive fields
        const loggedInUser = await User.findById(user._id)
            .select("-password -originalPassword");

        // Get user's streams if they exist
        const streams = await Stream.find({ user: user._id })
            .populate({
                path: "caption",
                select: "name isActive"
            });

        return res.status(200).json({
            status: 200,
            message: "Login successful",
            data: {
                ...loggedInUser.toObject(),
                token: user.token,
                streams: streams
            }
        });

    } catch (error) {
        console.error("Login error:", error);
        return res.status(500).json({
            status: 500,
            message: "Login failed",
            error: error.message
        });
    }
}

const logoutUser = async (req, res) => {
    try {
        // Completely remove the token from the database
        await User.findByIdAndUpdate(
            req.user._id,
            { $unset: { token: 1 } }
        );

        return res.status(200).json({
            status: 200,
            message: "Logout successful"
        });
    } catch (error) {
        console.error("Logout error:", error);
        return res.status(500).json({
            status: 500,
            message: "Logout failed",
            error: error.message
        });
    }
}

const is18Plus = async (req, res) => {
    try {
        const { is18Plus } = req.body;
        if (!is18Plus) {
            return res.status(400).json({
                status: 400,
                message: "is18Plus is required"
            });
        }

        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(401).json({
                status: 401,
                message: "User not found"
            });
        }

        user.is18Plus = is18Plus;
        await user.save();

        return res.status(200).json({
            status: 200,
            message: "18+ status updated successfully"
        });
    } catch (error) {
        console.error("Error checking 18+ status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check 18+ status",
            error: error.message
        });
    }
}

const getProfile = async (req, res) => {
    try {
        const userId = req.user._id;

        const user = await User.findById(userId)
            .select("-password -originalPassword");

        // Get user's streams (including soft-deleted ones for profile view)
        const streams = await Stream.find({ user: userId })
            .populate({
                path: "caption",
                select: "name isActive"
            })
            .sort({ createdAt: -1 });

        // Filter active gallery images and sort by upload date (newest first)
        const activeGalleryImages = user.gallery
            ? user.gallery
                .filter(img => img.isActive)
                .sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt))
            : [];

        // Get follow statistics
        const followersCount = await Following.getFollowersCount(userId);
        const followingCount = await Following.getFollowingCount(userId);

        return res.status(200).json({
            status: 200,
            message: "Profile retrieved successfully",
            data: {
                ...user.toObject(),
                gallery: activeGalleryImages,
                galleryCount: activeGalleryImages.length,
                streams,
                followStats: {
                    followersCount,
                    followingCount
                }
            }
        });
    } catch (error) {
        console.error("Error retrieving profile:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve profile",
            error: error.message
        });
    }
}

const isStreamCreator = async (req, res) => {
    try {
        const { isCreator } = req.body;

        // Check if isCreator field is provided
        if (isCreator === undefined) {
            return res.status(400).json({
                status: 400,
                message: "isCreator field is required"
            });
        }

        const user = await User.findById(req.user._id).select("-password -originalPassword");
        if (!user) {
            return res.status(401).json({
                status: 401,
                message: "User not found"
            });
        }

        // Determine the new creator status
        let newCreatorStatus;
        if (typeof isCreator === 'boolean') {
            newCreatorStatus = isCreator;
        } else if (typeof isCreator === 'string') {
            newCreatorStatus = isCreator.toLowerCase() === 'true' || isCreator === 'yes' || isCreator === 'Yes';
        } else {
            newCreatorStatus = Boolean(isCreator); // Convert other types to boolean
        }

        // Check if status is changing from regular user to creator
        const isBecomingCreator = !user.isStreamCreator && newCreatorStatus;

        // Update user's creator status
        user.isStreamCreator = newCreatorStatus;

        // If user is becoming a creator for the first time, ensure creator wallet is initialized
        if (isBecomingCreator) {
            // Make sure creator wallet is initialized
            if (!user.creatorWallet) {
                user.creatorWallet = {
                    diamonds: 0,
                    pendingDiamonds: 0,
                    totalEarned: 0
                };
            }

            console.log(`User ${user._id} has become a creator. Creator wallet initialized.`);
        }

        // Save the updated user
        await user.save();

        return res.status(200).json({
            status: 200,
            data: {
                _id: user._id,
                username: user.username,
                email: user.email,
                isStreamCreator: user.isStreamCreator,
                wallet: user.wallet,
                creatorWallet: user.isStreamCreator ? user.creatorWallet : undefined
            },
            message: `Stream creator status set to ${user.isStreamCreator}`
        });
    } catch (error) {
        console.error("Error updating stream creator status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update stream creator status",
            error: error.message
        });
    }
}

const profileImageUpload = async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({
                status: 400,
                message: "No image file provided"
            });
        }

        // Upload file to S3 in 'profile-pictures' folder
        const uploadResult = await doUpload(req, 'profile-pictures');

        if (!uploadResult.status) {
            return res.status(400).json({
                status: 400,
                message: uploadResult.message || "Failed to upload profile image",
                errors: uploadResult.errors
            });
        }

        // Update user's profilePicture field with the S3 URL
        const updatedUser = await User.findByIdAndUpdate(
            req.user._id,
            { profilePicture: uploadResult.url },
            { new: true }
        ).select("-password -originalPassword");

        return res.status(200).json({
            status: 200,
            message: "Profile picture updated successfully",
            data: updatedUser
        });
    } catch (error) {
        console.error("Error uploading profile picture:", error);
        // Check if it's a multer error
        if (error.name === 'MulterError') {
            let errorMessage = 'File upload error';
            if (error.code === 'LIMIT_FILE_SIZE') {
                errorMessage = 'File size exceeds the limit (5MB)';
            }
            return res.status(400).json({
                status: 400,
                message: errorMessage,
                error: error.message
            });
        }

        return res.status(500).json({
            status: 500,
            message: "Failed to update profile picture",
            error: error.message
        });
    }
};

/**
 * Upload multiple images to user gallery (max 3 images)
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const uploadGalleryImages = async (req, res) => {
    try {
        // Check if files are provided
        if (!req.files || req.files.length === 0) {
            return res.status(400).json({
                status: 400,
                message: "No image files provided"
            });
        }

        // Check if more than 3 files are uploaded
        if (req.files.length > 3) {
            return res.status(400).json({
                status: 400,
                message: "Maximum 3 images allowed per upload"
            });
        }

        // Get current user
        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Check current gallery count
        const currentGalleryCount = user.gallery ? user.gallery.filter(img => img.isActive).length : 0;
        const totalAfterUpload = currentGalleryCount + req.files.length;

        if (totalAfterUpload > 3) {
            return res.status(400).json({
                status: 400,
                message: `Cannot upload ${req.files.length} images. You can only have maximum 3 images in gallery. Current: ${currentGalleryCount}`
            });
        }

        // Upload files to S3 in 'user-gallery' folder
        const uploadResult = await multipleUpload(req, 'user-gallery');

        if (!uploadResult.status) {
            return res.status(400).json({
                status: 400,
                message: uploadResult.message || "Failed to upload gallery images",
                errors: uploadResult.errors
            });
        }

        // Prepare new gallery images
        const newGalleryImages = uploadResult.data.map(upload => ({
            imageUrl: upload.url,
            uploadedAt: new Date(),
            isActive: true
        }));

        // Add new images to user's gallery
        const updatedUser = await User.findByIdAndUpdate(
            req.user._id,
            {
                $push: {
                    gallery: {
                        $each: newGalleryImages
                    }
                }
            },
            { new: true }
        ).select("-password -originalPassword");

        return res.status(200).json({
            status: 200,
            message: `Successfully uploaded ${req.files.length} image(s) to gallery`,
            data: {
                uploadedImages: newGalleryImages,
                totalGalleryImages: updatedUser.gallery.filter(img => img.isActive).length,
                user: updatedUser
            }
        });

    } catch (error) {
        console.error("Error uploading gallery images:", error);

        // Handle validation errors
        if (error.name === 'ValidationError') {
            return res.status(400).json({
                status: 400,
                message: "Validation error",
                error: error.message
            });
        }

        // Handle multer errors
        if (error.name === 'MulterError') {
            let errorMessage = 'File upload error';
            if (error.code === 'LIMIT_FILE_SIZE') {
                errorMessage = 'One or more files exceed the size limit (5MB per file)';
            } else if (error.code === 'LIMIT_FILE_COUNT') {
                errorMessage = 'Too many files uploaded';
            }
            return res.status(400).json({
                status: 400,
                message: errorMessage,
                error: error.message
            });
        }

        return res.status(500).json({
            status: 500,
            message: "Failed to upload gallery images",
            error: error.message
        });
    }
};

/**
 * Remove an image from user gallery
 * @param {Object} req - Express request object
 * @param {Object} res - Express response object
 */
const removeGalleryImage = async (req, res) => {
    try {
        const { imageId } = req.params;

        if (!imageId) {
            return res.status(400).json({
                status: 400,
                message: "Image ID is required"
            });
        }

        // Find user and update gallery
        const user = await User.findById(req.user._id);
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Find the image in gallery
        const imageIndex = user.gallery.findIndex(img => img._id.toString() === imageId);
        if (imageIndex === -1) {
            return res.status(404).json({
                status: 404,
                message: "Image not found in gallery"
            });
        }

        // Mark image as inactive instead of removing (for data integrity)
        user.gallery[imageIndex].isActive = false;
        await user.save();

        // Get updated user data
        const updatedUser = await User.findById(req.user._id)
            .select("-password -originalPassword");

        return res.status(200).json({
            status: 200,
            message: "Image removed from gallery successfully",
            data: {
                removedImageId: imageId,
                totalGalleryImages: updatedUser.gallery.filter(img => img.isActive).length,
                user: updatedUser
            }
        });

    } catch (error) {
        console.error("Error removing gallery image:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to remove gallery image",
            error: error.message
        });
    }
};

const updateUserProfile = async (req, res) => {
    try {
        const userId = req.user._id;
        const { username, bio, address } = req.body;

        if (username === undefined && bio === undefined && address === undefined) {
            return res.status(400).json({
                status: 400,
                message: "Nothing to update. Provide username, bio or address."
            });
        }

        const update = {};

        if (username !== undefined) {
            const trimmed = String(username).trim();

            if (trimmed.length < 3) {
                return res.status(400).json({
                    status: 400,
                    message: "Username must be at least 3 characters long"
                });
            }

            // Check uniqueness (case-insensitive)
            const existing = await User.findOne({
                _id: { $ne: userId },
                username: { $regex: new RegExp(`^${trimmed}$`, "i") }
            });
            if (existing) {
                return res.status(409).json({
                    status: 409,
                    message: "Username already in use"
                });
            }

            update.username = trimmed;
        }

        if (bio !== undefined) update.bio = String(bio).trim();
        if (address !== undefined) update.address = String(address).trim();

        const updatedUser = await User.findByIdAndUpdate(
            userId,
            { $set: update },
            { new: true, runValidators: true, context: "query" }
        ).select("-password -originalPassword");

        return res.status(200).json({
            status: 200,
            message: "Profile updated successfully",
            data: updatedUser
        });
    } catch (error) {
        console.error("Error updating profile:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update profile",
            error: error.message
        });
    }
};


module.exports = {
    registerUser,
    loginUser,
    logoutUser,
    is18Plus,
    getProfile,
    getTokenData,
    isStreamCreator,
    profileImageUpload,
    uploadGalleryImages,
    removeGalleryImage,
    updateUserProfile
}