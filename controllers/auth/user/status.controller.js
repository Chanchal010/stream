const Status = require("../../../Models/auth/user/status.model");
const Following = require("../../../Models/auth/user/following.model");
const User = require("../../../Models/auth/user/user.model");
const mongoose = require("mongoose");


/**
 * Create a new status (only for creators)
 */
const createStatus = async (req, res) => {
    try {
        const userId = req.user._id;
        const {
            mediaUrl,      
            type,           // "image" or "video"
            caption,
            backgroundColor,
            thumbnailUrl,   // Optional 
            duration,       // Optional 
            fileMetadata    // Optional 
        } = req.body;

        // Check if user is a creator first
        const user = await User.findById(userId)
            .select('username profilePicture isStreamCreator');

        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // NEW: Check if user is a stream creator
        if (!user.isStreamCreator) {
            return res.status(403).json({
                status: 403,
                message: "Only creators can upload status. Please become a creator first to share your status.",
                code: "CREATOR_REQUIRED"
            });
        }

        // Validate required fields
        if (!mediaUrl || !type) {
            return res.status(400).json({
                status: 400,
                message: "Media URL and type are required"
            });
        }

        // Validate media URL format
        const urlPattern = /^https?:\/\/.+/;
        if (!urlPattern.test(mediaUrl)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid media URL format. Must be a valid HTTP/HTTPS URL"
            });
        }

        // Validate type
        if (!['image', 'video'].includes(type)) {
            return res.status(400).json({
                status: 400,
                message: "Type must be either 'image' or 'video'"
            });
        }

        // Validate thumbnail URL if provided
        if (thumbnailUrl && !urlPattern.test(thumbnailUrl)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid thumbnail URL format. Must be a valid HTTP/HTTPS URL"
            });
        }

        // Validate duration for videos
        if (type === 'video' && duration && (isNaN(duration) || duration < 0)) {
            return res.status(400).json({
                status: 400,
                message: "Duration must be a positive number for videos"
            });
        }

        // Set expiration time (24 hours from now)
        const expiresAt = new Date();
        expiresAt.setHours(expiresAt.getHours() + 24);

        // Prepare file metadata if provided
        let processedFileMetadata = null;
        if (fileMetadata && typeof fileMetadata === 'object') {
            processedFileMetadata = {
                originalName: fileMetadata.originalName || null,
                fileSize: fileMetadata.fileSize || null,
                mimeType: fileMetadata.mimeType || null,
                uploadedAt: fileMetadata.uploadedAt ? new Date(fileMetadata.uploadedAt) : new Date()
            };
        }

        // Create status
        const status = new Status({
            user: userId,
            type: type,
            mediaUrl: mediaUrl,
            thumbnailUrl: thumbnailUrl || null,
            caption: caption || '',
            backgroundColor: backgroundColor || '#000000',
            duration: type === 'video' ? (duration || 0) : 0,
            fileMetadata: processedFileMetadata,
            expiresAt,
            userData: {
                username: user.username,
                profilePicture: user.profilePicture,
                isStreamCreator: user.isStreamCreator // This will always be true now
            }
        });

        await status.save();

        return res.status(201).json({
            status: 201,
            message: "Status created successfully",
            data: status
        });

    } catch (error) {
        console.error("Error creating status:", error);

        // Handle validation errors
        if (error.name === 'ValidationError') {
            const validationErrors = Object.values(error.errors).map(err => err.message);
            return res.status(400).json({
                status: 400,
                message: "Validation error",
                errors: validationErrors
            });
        }

        return res.status(500).json({
            status: 500,
            message: "Failed to create status",
            error: error.message
        });
    }
};


/**
 * Get user's own statuses
 */
const getMyStatuses = async (req, res) => {
    try {
        const userId = req.user._id;

        const statuses = await Status.getActiveStatusesForUser(userId);

        // Format statuses to include all necessary display information
        const formattedStatuses = statuses.map(status => {
            const statusObj = status.toObject();

            // Add display metadata
            statusObj.displayInfo = {
                hasVideo: status.type === 'video',
                hasImage: status.type === 'image',
                hasThumbnail: !!status.thumbnailUrl,
                isExpired: status.expiresAt < new Date(),
                timeRemaining: Math.max(0, status.expiresAt - new Date()) / 1000 // seconds
            };

            return statusObj;
        });

        return res.status(200).json({
            status: 200,
            message: "Your statuses retrieved successfully",
            data: {
                statuses: formattedStatuses,
                count: formattedStatuses.length
            }
        });

    } catch (error) {
        console.error("Error getting user statuses:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get statuses",
            error: error.message
        });
    }
};

/**
 * Get statuses from followed users
 */
const getFollowingStatuses = async (req, res) => {
    try {
        const userId = req.user._id;

        // Get users that current user is following
        const following = await Following.find({
            follower: userId,
            isActive: true
        }).select('following');

        const followingIds = following.map(f => f.following);

        // Get statuses from followed users
        const statuses = await Status.getStatusesFromFollowing(userId, followingIds);

        // Group statuses by user and format for display
        const groupedStatuses = {};
        statuses.forEach(status => {
            const statusUserId = status.user._id.toString();
            if (!groupedStatuses[statusUserId]) {
                groupedStatuses[statusUserId] = {
                    user: status.user,
                    statuses: []
                };
            }

            // Format status with display info
            const statusObj = status.toObject();
            statusObj.displayInfo = {
                hasVideo: status.type === 'video',
                hasImage: status.type === 'image',
                hasThumbnail: !!status.thumbnailUrl,
                isExpired: status.expiresAt < new Date(),
                timeRemaining: Math.max(0, status.expiresAt - new Date()) / 1000,
                canView: true // Since they're following
            };

            groupedStatuses[statusUserId].statuses.push(statusObj);
        });

        const formattedStatuses = Object.values(groupedStatuses);

        return res.status(200).json({
            status: 200,
            message: "Following statuses retrieved successfully",
            data: {
                users: formattedStatuses,
                totalUsers: formattedStatuses.length,
                totalStatuses: statuses.length
            }
        });

    } catch (error) {
        console.error("Error getting following statuses:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get following statuses",
            error: error.message
        });
    }
};

/**
 * View a specific status
 */
const viewStatus = async (req, res) => {
    try {
        const { statusId } = req.params;
        const viewerId = req.user._id;

        if (!mongoose.Types.ObjectId.isValid(statusId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid status ID format"
            });
        }

        const status = await Status.findById(statusId)
            .populate('user', 'username profilePicture isStreamCreator');

        if (!status) {
            return res.status(404).json({
                status: 404,
                message: "Status not found"
            });
        }

        // Check if status is expired
        if (status.expiresAt < new Date()) {
            return res.status(410).json({
                status: 410,
                message: "Status has expired"
            });
        }

        // Check if viewer is following the status owner or is the owner
        if (status.user._id.toString() !== viewerId.toString()) {
            const isFollowing = await Following.isFollowing(viewerId, status.user._id);
            if (!isFollowing) {
                return res.status(403).json({
                    status: 403,
                    message: "You can only view statuses from users you follow"
                });
            }
        }

        // Add view if not the owner
        if (status.user._id.toString() !== viewerId.toString()) {
            const viewer = await User.findById(viewerId)
                .select('username profilePicture');

            await status.addView(viewerId, {
                username: viewer.username,
                profilePicture: viewer.profilePicture
            });
        }

        // Format status with display info
        const statusObj = status.toObject();
        statusObj.displayInfo = {
            hasVideo: status.type === 'video',
            hasImage: status.type === 'image',
            hasThumbnail: !!status.thumbnailUrl,
            isExpired: false, // We already checked this above
            timeRemaining: Math.max(0, status.expiresAt - new Date()) / 1000,
            isOwner: status.user._id.toString() === viewerId.toString(),
            mediaReady: true // Since we're using pre-uploaded URLs
        };

        return res.status(200).json({
            status: 200,
            message: "Status retrieved successfully",
            data: statusObj
        });

    } catch (error) {
        console.error("Error viewing status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to view status",
            error: error.message
        });
    }
};

// Keep other existing methods the same...
const deleteStatus = async (req, res) => {
    try {
        const { statusId } = req.params;
        const userId = req.user._id;

        if (!mongoose.Types.ObjectId.isValid(statusId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid status ID format"
            });
        }

        const status = await Status.findById(statusId);

        if (!status) {
            return res.status(404).json({
                status: 404,
                message: "Status not found"
            });
        }

        // Check if user owns the status
        if (status.user.toString() !== userId.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You can only delete your own statuses"
            });
        }

        status.isActive = false;
        await status.save();

        return res.status(200).json({
            status: 200,
            message: "Status deleted successfully"
        });

    } catch (error) {
        console.error("Error deleting status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete status",
            error: error.message
        });
    }
};

const getStatusViews = async (req, res) => {
    try {
        const { statusId } = req.params;
        const userId = req.user._id;

        if (!mongoose.Types.ObjectId.isValid(statusId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid status ID format"
            });
        }

        const status = await Status.findById(statusId);

        if (!status) {
            return res.status(404).json({
                status: 404,
                message: "Status not found"
            });
        }

        // Check if user owns the status
        if (status.user.toString() !== userId.toString()) {
            return res.status(403).json({
                status: 403,
                message: "You can only view analytics for your own statuses"
            });
        }

        return res.status(200).json({
            status: 200,
            message: "Status views retrieved successfully",
            data: {
                statusId: status._id,
                viewCount: status.viewCount,
                views: status.views.sort((a, b) => new Date(b.viewedAt) - new Date(a.viewedAt))
            }
        });

    } catch (error) {
        console.error("Error getting status views:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get status views",
            error: error.message
        });
    }
};

// Admin Controllers (keep existing)
const getAllStatuses = async (req, res) => {
    try {
        const { page = 1, limit = 20, type, isActive } = req.query;
        const skip = (page - 1) * limit;

        const filter = {};
        if (type) filter.type = type;
        if (isActive !== undefined) filter.isActive = isActive === 'true';

        const statuses = await Status.find(filter)
            .populate('user', 'username profilePicture isStreamCreator')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));

        const totalStatuses = await Status.countDocuments(filter);

        return res.status(200).json({
            status: 200,
            message: "All statuses retrieved successfully",
            data: {
                statuses,
                totalStatuses,
                page: parseInt(page),
                totalPages: Math.ceil(totalStatuses / limit)
            }
        });

    } catch (error) {
        console.error("Error getting all statuses:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get all statuses",
            error: error.message
        });
    }
};

const getStatusAnalytics = async (req, res) => {
    try {
        const totalStatuses = await Status.countDocuments();
        const activeStatuses = await Status.countDocuments({
            isActive: true,
            expiresAt: { $gt: new Date() }
        });
        const expiredStatuses = await Status.countDocuments({
            expiresAt: { $lt: new Date() }
        });

        const typeDistribution = await Status.aggregate([
            { $group: { _id: '$type', count: { $sum: 1 } } }
        ]);

        const topUsers = await Status.aggregate([
            { $group: { _id: '$user', statusCount: { $sum: 1 }, totalViews: { $sum: '$viewCount' } } },
            { $sort: { statusCount: -1 } },
            { $limit: 10 },
            { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
            { $unwind: '$user' },
            {
                $project: {
                    statusCount: 1,
                    totalViews: 1,
                    'user.username': 1,
                    'user.profilePicture': 1,
                    'user.isStreamCreator': 1
                }
            }
        ]);

        return res.status(200).json({
            status: 200,
            message: "Status analytics retrieved successfully",
            data: {
                overview: {
                    totalStatuses,
                    activeStatuses,
                    expiredStatuses
                },
                typeDistribution,
                topUsers
            }
        });

    } catch (error) {
        console.error("Error getting status analytics:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get status analytics",
            error: error.message
        });
    }
};

module.exports = {
    createStatus,
    getMyStatuses,
    getFollowingStatuses,
    viewStatus,
    deleteStatus,
    getStatusViews,
    // Admin functions
    getAllStatuses,
    getStatusAnalytics
};
