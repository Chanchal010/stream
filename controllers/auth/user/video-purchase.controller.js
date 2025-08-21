const mongoose = require("mongoose");
const Video = require("../../../Models/auth/user/video.model");
const User = require("../../../Models/auth/user/user.model");
const VideoPurchase = require("../../../Models/auth/user/video-purchase.model");
const VideoAnalytics = require("../../../Models/auth/user/video-analytics.model");

/**
 * Purchase a video (currently without actual payment)
 */
const purchaseVideo = async (req, res) => {
    try {
        const { videoId } = req.body;
        const userId = req.user._id;
        
        // Validate video ID
        if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
            return res.status(400).json({
                status: 400,
                message: "Valid video ID is required"
            });
        }

        // Check if video exists
        const video = await Video.findById(videoId);
        if (!video) {
            return res.status(404).json({
                status: 404,
                message: "Video not found"
            });
        }

        // Check if user is trying to purchase their own video
        if (video.userId.toString() === userId.toString()) {
            return res.status(400).json({
                status: 400,
                message: "You cannot purchase your own video"
            });
        }

        // Check if user has already purchased this video
        const existingPurchase = await VideoPurchase.findOne({
            user: userId,
            video: videoId
        });

        if (existingPurchase) {
            return res.status(400).json({
                status: 400,
                message: "You have already purchased this video",
                data: existingPurchase
            });
        }

        // Create purchase record
        const purchase = new VideoPurchase({
            user: userId,
            video: videoId,
            diamondsPaid: video.priceDiamonds || 100, // Use priceDiamonds or default to 100
            purchaseDate: new Date()
        });

        await purchase.save();

        // Increment video purchase count
        await Video.findByIdAndUpdate(
            videoId,
            { $inc: { purchaseCount: 1 } }
        );

        // Record purchase in analytics for ranking calculation
        try {
            await VideoAnalytics.recordPurchase(videoId, video.userId, video.priceDiamonds || 100);
        } catch (analyticsError) {
            console.error("Error recording video purchase analytics:", analyticsError);
            // Don't fail the main request if analytics fails
        }

        return res.status(200).json({
            status: 200,
            message: "Video purchased successfully",
            data: purchase
        });
    } catch (error) {
        console.error("Error purchasing video:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to purchase video",
            error: error.message
        });
    }
};

/**
 * Get all videos purchased by the current user
 */
const getPurchasedVideos = async (req, res) => {
    try {
        const userId = req.user._id;
        
        // Find all purchases by the user
        const purchases = await VideoPurchase.find({ user: userId })
            .sort({ purchaseDate: -1 });
        
        // Get all video IDs
        const videoIds = purchases.map(purchase => purchase.video);
        
        // Get video details
        const videos = await Video.find({
            _id: { $in: videoIds }
        }).populate({
            path: 'userId',
            select: 'username profilePicture'
        });

        // Map videos with purchase information
        const videosWithPurchaseInfo = videos.map(video => {
            const purchase = purchases.find(p => p.video.toString() === video._id.toString());
            return {
                ...video.toObject(),
                purchaseDate: purchase.purchaseDate,
                diamondsPaid: purchase.diamondsPaid,
                isUnlocked: true,
                isLocked: false,
                requiresPurchase: false
            };
        });

        return res.status(200).json({
            status: 200,
            message: "Purchased videos retrieved successfully",
            data: {
                videos: videosWithPurchaseInfo,
                totalPurchased: videosWithPurchaseInfo.length
            }
        });
    } catch (error) {
        console.error("Error retrieving purchased videos:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve purchased videos",
            error: error.message
        });
    }
};

/**
 * Check if the user has purchased a specific video
 */
const checkPurchaseStatus = async (req, res) => {
    try {
        const { videoId } = req.params;
        const userId = req.user._id;
        
        // Validate video ID
        if (!videoId || !mongoose.Types.ObjectId.isValid(videoId)) {
            return res.status(400).json({
                status: 400,
                message: "Valid video ID is required"
            });
        }

        // Check if video exists
        const video = await Video.findById(videoId);
        if (!video) {
            return res.status(404).json({
                status: 404,
                message: "Video not found"
            });
        }

        // If it's the creator's own video, they have access
        if (video.userId.toString() === userId.toString()) {
            return res.status(200).json({
                status: 200,
                data: {
                    hasPurchased: true,
                    isCreator: true,
                    videoId,
                    isPaid: video.isPaid,
                    price: video.price
                }
            });
        }

        // Check if the video is free
        if (!video.isPaid) {
            return res.status(200).json({
                status: 200,
                data: {
                    hasPurchased: true,
                    isFree: true,
                    videoId,
                    isPaid: false,
                    price: 0
                }
            });
        }

        // Check if user has purchased this video
        const purchase = await VideoPurchase.findOne({
            user: userId,
            video: videoId
        });

        return res.status(200).json({
            status: 200,
            data: {
                hasPurchased: !!purchase,
                purchaseDate: purchase ? purchase.purchaseDate : null,
                diamondsPaid: purchase ? purchase.diamondsPaid : null,
                videoId,
                isPaid: video.isPaid,
                price: video.price,
                priceDiamonds: video.priceDiamonds,
                isUnlocked: !!purchase || !video.isPaid,
                isLocked: !purchase && video.isPaid,
                requiresPurchase: !purchase && video.isPaid
            }
        });
    } catch (error) {
        console.error("Error checking video purchase status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check purchase status",
            error: error.message
        });
    }
};

/**
 * Check purchase status for all videos from a creator
 */
const checkCreatorVideosPurchaseStatus = async (req, res) => {
    try {
        const { creatorId } = req.params;
        const userId = req.user._id;
        
        // Validate creator ID
        if (!creatorId || !mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Valid creator ID is required"
            });
        }

        // Get all videos by the creator
        const creatorVideos = await Video.find({ userId: creatorId }).select('_id');
        const creatorVideoIds = creatorVideos.map(video => video._id);
        
        // Find purchases for these videos
        const purchases = await VideoPurchase.find({
            user: userId,
            video: { $in: creatorVideoIds }
        });
        
        const purchasedVideoIds = purchases.map(purchase => purchase.video.toString());
        
        return res.status(200).json({
            status: 200,
            message: "Purchase status retrieved successfully",
            data: {
                purchasedVideoIds,
                totalPurchased: purchasedVideoIds.length
            }
        });
    } catch (error) {
        console.error("Error checking creator videos purchase status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check purchase status",
            error: error.message
        });
    }
};

module.exports = {
    purchaseVideo,
    getPurchasedVideos,
    checkPurchaseStatus,
    checkCreatorVideosPurchaseStatus
};