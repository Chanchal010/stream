const mongoose = require("mongoose");
const Video = require("../../../Models/auth/user/video.model");
const User = require("../../../Models/auth/user/user.model");
const UserVideo = require("../../../Models/auth/user/user-video.model");
const VideoPurchase = require("../../../Models/auth/user/video-purchase.model");
const VideoAnalytics = require("../../../Models/auth/user/video-analytics.model");

/**
 * Create a new video record with pre-uploaded video URL
 */
const uploadUserVideo = async (req, res) => {
    try {
        const { title, isPaid=true, price=0, description="", videoUrl } = req.body;
        const userId = req.user._id;

        // Check if user is a creator
        const user = await User.findById(userId);
        if (!user.isStreamCreator) {
            return res.status(403).json({
                status: 403,
                message: "Only creators can upload videos"
            });
        }

        if (!title) {
            return res.status(400).json({
                status: 400,
                message: "Video title is required"
            });
        }

        if (!videoUrl) {
            return res.status(400).json({
                status: 400,
                message: "Video URL is required"
            });
        }

        // Parse price as a number
        const videoPrice = parseFloat(price);
        if (isNaN(videoPrice) || videoPrice < 0) {
            return res.status(400).json({
                status: 400,
                message: "Price must be a non-negative number"
            });
        }

        // Create video document
        const video = new Video({
            userId,
            title,
            description: description || "",
            videoUrl: videoUrl,
            isPaid: isPaid === "true" || isPaid === true,
            price: videoPrice,
            // For backward compatibility
            isFanClubOnly: isPaid === "true" || isPaid === true,
            status: "ready" // For simplicity, assuming video is ready immediately
        });

        await video.save();

        // Update user's video count
        await User.findByIdAndUpdate(
            userId,
            { $inc: { videoCount: 1 } }
        );

        return res.status(201).json({
            status: 201,
            message: "Video uploaded successfully",
            data: video
        });
    } catch (error) {
        console.error("Error uploading video:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to upload video",
            error: error.message
        });
    }
};

/**
 * Get all videos by user ID
 */
const getVideosByUserId = async (req, res) => {
    try {
        const { userId } = req.params;
        const currentUserId = req.user._id;
        
        // Validate user ID
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        // Check if the target user is a creator
        const targetUser = await User.findById(userId);
        if (!targetUser || !targetUser.isStreamCreator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        // Get all videos by the creator
        const videos = await Video.find({ userId })
            .sort({ createdAt: -1 });

        // If viewing own videos, mark all as unlocked
        let purchasedVideoIds = [];
        
        if (userId !== currentUserId.toString()) {
            // Get purchased videos by the current user from this creator
            const VideoPurchase = require("../../../Models/auth/user/video-purchase.model");
            
            // Get all videos by the creator first
            const creatorVideos = await Video.find({ userId }).select('_id');
            const creatorVideoIds = creatorVideos.map(video => video._id);
            
            // Find purchases for these videos
            const purchases = await VideoPurchase.find({
                user: currentUserId,
                video: { $in: creatorVideoIds }
            });
            
            purchasedVideoIds = purchases.map(purchase => purchase.video.toString());
            
            // Log for debugging
            console.log(`Found ${purchasedVideoIds.length} purchased videos for user ${currentUserId} from creator ${userId}`);
        }

        // Add purchase status to each video
        const videosWithLockStatus = videos.map(video => {
            const videoObj = video.toObject();
            
            // A video is unlocked if:
            // 1. The user is the creator
            // 2. The video is free (not paid)
            // 3. The user has purchased the video
            videoObj.isUnlocked = userId === currentUserId.toString() || 
                                !video.isPaid || 
                                purchasedVideoIds.includes(video._id.toString());
            
            videoObj.isLocked = !videoObj.isUnlocked;
            videoObj.requiresPurchase = video.isPaid && !purchasedVideoIds.includes(video._id.toString());
            
            return videoObj;
        });

        const total = videos.length;
        const paidVideosCount = await Video.countDocuments({ userId, isPaid: true });
        const freeVideosCount = total - paidVideosCount;
        const purchasedCount = purchasedVideoIds.length;

        // Get creator data to include in response
        const creator = {
            _id: targetUser._id,
            username: targetUser.username,
            profilePicture: targetUser.profilePicture,
            isStreamCreator: targetUser.isStreamCreator,
            videoCount: targetUser.videoCount || 0,
            fanClubMemberCount: targetUser.fanClubMemberCount || 0,
            favoriteCount: targetUser.favoriteCount || 0,
            email: targetUser.email
        };

        return res.status(200).json({
            status: 200,
            message: "Videos retrieved successfully",

            data: {
                creator: creator,
                videos: videosWithLockStatus,
                totalVideos: total,
                paidVideosCount,
                freeVideosCount,
                purchasedCount,
                isCreator: targetUser.isStreamCreator,
                isOwnProfile: userId === currentUserId.toString(),
                
            }
        });
    } catch (error) {
        console.error("Error fetching videos:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve videos",
            error: error.message
        });
    }
};

/**
 * Get video by ID
 */
const getVideoById = async (req, res) => {
    try {
        const { videoId } = req.params;
        const currentUserId = req.user._id;
        
        // Validate video ID
        if (!mongoose.Types.ObjectId.isValid(videoId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid video ID format"
            });
        }

        // Get the video
        const video = await Video.findById(videoId);
        if (!video) {
            return res.status(404).json({
                status: 404,
                message: "Video not found"
            });
        }

        // Check if user has permission to view this video
        const isCreator = video.userId.toString() === currentUserId.toString();
        let hasPurchased = false;
        
        if (video.isPaid && !isCreator) {
            // Check if user has purchased this video
            const VideoPurchase = require("../../../Models/auth/user/video-purchase.model");
            const purchase = await VideoPurchase.findOne({
                user: currentUserId,
                video: videoId
            });
            
            hasPurchased = !!purchase;
            
            if (!hasPurchased) {
                // Return video info without the actual video URL
                const creator = await User.findById(video.userId, 'username profilePicture');
                
                return res.status(200).json({
                    status: 200,
                    message: "This video requires purchase to watch",
                    data: {
                        _id: video._id,
                        title: video.title,
                        description: video.description,
                        thumbnailUrl: video.thumbnailUrl,
                        views: video.views,
                        isPaid: video.isPaid,
                        price: video.price,
                        duration: video.duration,
                        createdAt: video.createdAt,
                        creator: creator,
                        requiresPurchase: true
                    }
                });
            }
        }

        // Increment video views
        await Video.findByIdAndUpdate(
            videoId,
            { $inc: { views: 1 } }
        );

        // Record view in analytics for ranking calculation
        try {
            await VideoAnalytics.recordView(videoId, video.userId);
        } catch (analyticsError) {
            console.error("Error recording video view analytics:", analyticsError);
            // Don't fail the main request if analytics fails
        }

        // Get updated video
        const updatedVideo = await Video.findById(videoId);
        const creator = await User.findById(updatedVideo.userId, 'username profilePicture');

        return res.status(200).json({
            status: 200,
            message: "Video retrieved successfully",
            data: {
                ...updatedVideo.toObject(),
                creator
            }
        });
    } catch (error) {
        console.error("Error fetching video:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve video",
            error: error.message
        });
    }
};

/**
 * Update creator status
 */
const updateCreatorStatus = async (req, res) => {
    try {
        const userId = req.user._id;
        const { isStreamCreator } = req.body;
        
        if (isStreamCreator === undefined) {
            return res.status(400).json({
                status: 400,
                message: "isStreamCreator field is required"
            });
        }

        const user = await User.findByIdAndUpdate(
            userId,
            { isStreamCreator },
            { new: true }
        ).select("-password -originalPassword");

        return res.status(200).json({
            status: 200,
            message: "Creator status updated successfully",
            data: user
        });
    } catch (error) {
        console.error("Error updating creator status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update creator status",
            error: error.message
        });
    }
};

/**
 * Join fan club
 */
const joinFanClub = async (req, res) => {
    try {
        const currentUserId = req.user._id;
        const { creatorId } = req.body;
        
        if (!creatorId) {
            return res.status(400).json({
                status: 400,
                message: "Creator ID is required"
            });
        }

        // Validate creator ID
        if (!mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid creator ID format"
            });
        }

        // Check if the target user is a creator
        const creator = await User.findById(creatorId);
        if (!creator || !creator.isStreamCreator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        // Can't join your own fan club
        if (creatorId === currentUserId.toString()) {
            return res.status(400).json({
                status: 400,
                message: "You cannot join your own fan club"
            });
        }

        // Check if already a fan club member
        let relationship = await UserVideo.findOne({
            userId: currentUserId,
            creatorId
        });

        if (relationship) {
            if (relationship.isFanClubMember) {
                return res.status(200).json({
                    status: 200,
                    message: "You are already a fan club member",
                    data: {
                        userId: currentUserId,
                        creatorId,
                        joinedAt: relationship.joinedFanClubAt,
                        isFanClubMember: true
                    }
                });
            }
            
            // Update existing relationship
            relationship.isFanClubMember = true;
            relationship.joinedFanClubAt = new Date();
            await relationship.save();
            
            // Update creator's fan club member count
            await User.findByIdAndUpdate(
                creatorId,
                { $inc: { fanClubMemberCount: 1 } }
            );
        } else {
            // Create new relationship
            relationship = new UserVideo({
                userId: currentUserId,
                creatorId,
                isFanClubMember: true,
                joinedFanClubAt: new Date(),
                favoriteVideos: []
            });
            await relationship.save();
            
            // Update creator's fan club member count
            await User.findByIdAndUpdate(
                creatorId,
                { $inc: { fanClubMemberCount: 1 } }
            );
        }

        return res.status(200).json({
            status: 200,
            message: "Successfully joined fan club",
            data: {
                userId: currentUserId,
                creatorId,
                joinedAt: relationship.joinedFanClubAt
            }
        });
    } catch (error) {
        console.error("Error joining fan club:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to join fan club",
            error: error.message
        });
    }
};

/**
 * Leave fan club
 */
const leaveFanClub = async (req, res) => {
    try {
        const currentUserId = req.user._id;
        const { creatorId } = req.body;
        
        if (!creatorId) {
            return res.status(400).json({
                status: 400,
                message: "Creator ID is required"
            });
        }

        // Check if a fan club member
        const relationship = await UserVideo.findOne({
            userId: currentUserId,
            creatorId
        });

        if (!relationship || !relationship.isFanClubMember) {
            return res.status(400).json({
                status: 400,
                message: "You are not a fan club member"
            });
        }
        
        // Update relationship
        relationship.isFanClubMember = false;
        relationship.joinedFanClubAt = null;
        await relationship.save();

        // Update creator's fan club member count
        await User.findByIdAndUpdate(
            creatorId,
            { $inc: { fanClubMemberCount: -1 } }
        );

        return res.status(200).json({
            status: 200,
            message: "Successfully left fan club"
        });
    } catch (error) {
        console.error("Error leaving fan club:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to leave fan club",
            error: error.message
        });
    }
};

/**
 * Toggle favorite status of a video
 */
const toggleFavoriteVideo = async (req, res) => {
    try {
        const currentUserId = req.user._id;
        const { videoId } = req.body;
        
        if (!videoId) {
            return res.status(400).json({
                status: 400,
                message: "Video ID is required"
            });
        }

        // Validate video ID
        if (!mongoose.Types.ObjectId.isValid(videoId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid video ID format"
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

        // Find relationship document or create it
        let relationship = await UserVideo.findOne({
            userId: currentUserId,
            creatorId: video.userId
        });

        if (!relationship) {
            relationship = new UserVideo({
                userId: currentUserId,
                creatorId: video.userId,
                favoriteVideos: []
            });
        }

        // Toggle favorite status
        const isFavorite = relationship.favoriteVideos.includes(videoId);
        let message;
        
        if (isFavorite) {
            // Remove from favorites
            relationship.favoriteVideos = relationship.favoriteVideos.filter(
                id => id.toString() !== videoId
            );
            message = "Video removed from favorites";
            
            // Decrement favorite count
            await Video.findByIdAndUpdate(
                videoId,
                { $inc: { favoriteCount: -1 } }
            );
            
            // Decrement user's favorite count
            await User.findByIdAndUpdate(
                video.userId,
                { $inc: { favoriteCount: -1 } }
            );
        } else {
            // Add to favorites
            relationship.favoriteVideos.push(videoId);
            message = "Video added to favorites";
            
            // Increment favorite count
            await Video.findByIdAndUpdate(
                videoId,
                { $inc: { favoriteCount: 1 } }
            );
            
            // Increment user's favorite count
            await User.findByIdAndUpdate(
                video.userId,
                { $inc: { favoriteCount: 1 } }
            );
        }

        await relationship.save();

        return res.status(200).json({
            status: 200,
            message,
            data: {
                isFavorite: !isFavorite
            }
        });
    } catch (error) {
        console.error("Error toggling favorite status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update favorite status",
            error: error.message
        });
    }
};

/**
 * Get favorite videos
 */
const getFavoriteVideos = async (req, res) => {
    try {
        const userId = req.user._id;
        
        // Find all relationships where the user has favorite videos
        const relationships = await UserVideo.find({
            userId,
            favoriteVideos: { $exists: true, $ne: [] }
        });
        
        if (!relationships || relationships.length === 0) {
            return res.status(200).json({
                status: 200,
                message: "No favorite videos found",
                data: {
                    videos: [],
                    totalVideos: 0
                }
            });
        }
        
        // Extract all favorite video IDs
        const favoriteVideoIds = relationships.reduce((acc, rel) => {
            return acc.concat(rel.favoriteVideos);
        }, []);
        
        // Get all favorite videos
        const videos = await Video.find({
            _id: { $in: favoriteVideoIds }
        })
            .sort({ createdAt: -1 });

        const total = videos.length;

        return res.status(200).json({
            status: 200,
            message: "Favorite videos retrieved successfully",
            data: {
                videos,
                totalVideos: total
            }
        });
    } catch (error) {
        console.error("Error fetching favorite videos:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve favorite videos",
            error: error.message
        });
    }
};

/**
 * Check if user is a fan club member of a specific creator
 */
const checkFanClubStatus = async (req, res) => {
    try {
        const currentUserId = req.user._id;
        const { creatorId } = req.params;
        
        if (!creatorId) {
            return res.status(400).json({
                status: 400,
                message: "Creator ID is required"
            });
        }

        // Validate creator ID
        if (!mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid creator ID format"
            });
        }

        // Check if the target user is a creator
        const creator = await User.findById(creatorId);
        if (!creator || !creator.isStreamCreator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        // Check if already a fan club member
        const relationship = await UserVideo.findOne({
            userId: currentUserId,
            creatorId
        });

        const isFanClubMember = relationship?.isFanClubMember || false;
        const joinedAt = relationship?.joinedFanClubAt || null;

        return res.status(200).json({
            status: 200,
            data: {
                isFanClubMember,
                joinedAt,
                creatorId,
                userId: currentUserId
            }
        });
    } catch (error) {
        console.error("Error checking fan club status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check fan club status",
            error: error.message
        });
    }
};

/**
 * Get user's video profile with video-related information
 */
const getVideoProfile = async (req, res) => {
    try {
        const userId = req.user._id;

        // Get basic user information
        const user = await User.findById(userId)
            .select("-password -originalPassword");
        
        if (!user) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Get user's videos if they're a creator
        let videos = [];
        if (user.isStreamCreator) {
            videos = await Video.find({ userId })
                .sort({ createdAt: -1 });
        }
        
        // Get user's fan club memberships
        const fanClubMemberships = await UserVideo.find({ 
            userId,
            isFanClubMember: true
        })
        .select('creatorId joinedFanClubAt')
        .populate({
            path: 'creatorId',
            select: 'username profilePicture'
        });
        
        // Get creators whose fan club the user has joined
        const creatorIds = fanClubMemberships.map(membership => membership.creatorId);
        
        // Get favorite videos
        const favoriteRelationships = await UserVideo.find({
            userId,
            favoriteVideos: { $exists: true, $ne: [] }
        }).select('favoriteVideos');
        
        const favoriteVideoIds = favoriteRelationships.reduce((acc, rel) => {
            return acc.concat(rel.favoriteVideos);
        }, []);
        
        // Get favorite videos with details
        const favoriteVideos = await Video.find({
            _id: { $in: favoriteVideoIds }
        })
        .sort({ createdAt: -1 })
        .populate({
            path: 'userId',
            select: 'username profilePicture'
        });

        // Get fan club members if user is a creator
        let fanClubMembers = [];
        if (user.isStreamCreator) {
            fanClubMembers = await UserVideo.find({
                creatorId: userId,
                isFanClubMember: true
            })
            .select('userId joinedFanClubAt')
            .populate({
                path: 'userId',
                select: 'username profilePicture'
            })
            .sort({ joinedFanClubAt: -1 });
        }
            
        return res.status(200).json({
            status: 200,
            message: "Video profile retrieved successfully",
            data: {
                user: {
                    _id: user._id,
                    username: user.username,
                    email: user.email,
                    profilePicture: user.profilePicture,
                    isStreamCreator: user.isStreamCreator,
                    videoCount: user.videoCount,
                    fanClubMemberCount: user.fanClubMemberCount,
                    favoriteCount: user.favoriteCount
                },
                videos,
                fanClubMemberships,
                favoriteVideos,
                fanClubMembers,
                stats: {
                    videoCount: user.videoCount,
                    fanClubMemberCount: user.fanClubMemberCount,
                    favoriteCount: user.favoriteCount,
                    joinedFanClubsCount: fanClubMemberships.length,
                    favoritedVideosCount: favoriteVideoIds.length
                }
            }
        });
    } catch (error) {
        console.error("Error retrieving video profile:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve video profile",
            error: error.message
        });
    }
};

/**
 * Get creator profile with videos based on purchase status
 */
const getCreatorProfile = async (req, res) => {
    try {
        const currentUserId = req.user._id;
        const { creatorId } = req.params;
        
        // Validate creator ID
        if (!mongoose.Types.ObjectId.isValid(creatorId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid creator ID format"
            });
        }

        // Get creator information
        const creator = await User.findById(creatorId)
            .select("_id username email profilePicture isStreamCreator videoCount fanClubMemberCount favoriteCount");
        
        if (!creator) {
            return res.status(404).json({
                status: 404,
                message: "Creator not found"
            });
        }

        // Check if user is actually a creator
        if (!creator.isStreamCreator) {
            return res.status(404).json({
                status: 404,
                message: "User is not a creator"
            });
        }

        // Get purchased videos if not viewing own profile
        let purchasedVideoIds = [];
        if (creatorId !== currentUserId.toString()) {
            const VideoPurchase = require("../../../Models/auth/user/video-purchase.model");
            const purchases = await VideoPurchase.find({
                user: currentUserId,
                creator: creatorId
            });
            
            purchasedVideoIds = purchases.map(purchase => purchase.video.toString());
        }

        // Get all videos sorted by creation date
        const videos = await Video.find({ userId: creatorId })
            .sort({ createdAt: -1 });

        const totalVideos = videos.length;
        
        // Get paid video count
        const paidVideosCount = await Video.countDocuments({ 
            userId: creatorId,
            isPaid: true
        });
        
        const freeVideosCount = totalVideos - paidVideosCount;

        // Check if current user has favorited any of the creator's videos
        const UserVideo = require("../../../Models/auth/user/user-video.model");
        const relationship = await UserVideo.findOne({
            userId: currentUserId,
            creatorId
        });
        
        let favoriteVideoIds = [];
        if (relationship && relationship.favoriteVideos && relationship.favoriteVideos.length > 0) {
            favoriteVideoIds = relationship.favoriteVideos.map(id => id.toString());
        }

        // Add isFavorite and lock status flags to videos
        const videosWithStatus = videos.map(video => {
            const videoObj = video.toObject();
            videoObj.isFavorite = favoriteVideoIds.includes(video._id.toString());
            
            // A video is unlocked if:
            // 1. The user is the creator
            // 2. The video is free (not paid)
            // 3. The user has purchased the video
            videoObj.isUnlocked = creatorId === currentUserId.toString() || 
                                !video.isPaid || 
                                purchasedVideoIds.includes(video._id.toString());
            
            videoObj.isLocked = !videoObj.isUnlocked;
            videoObj.requiresPurchase = video.isPaid && !purchasedVideoIds.includes(video._id.toString());
            
            return videoObj;
        });

        return res.status(200).json({
            status: 200,
            message: "Creator profile retrieved successfully",
            data: {
                creator,
                isOwnProfile: creatorId === currentUserId.toString(),
                videos: videosWithStatus,
                stats: {
                    totalVideos,
                    freeVideos: freeVideosCount,
                    paidVideos: paidVideosCount,
                    purchasedVideos: purchasedVideoIds.length,
                    unlockedVideos: videosWithStatus.filter(v => v.isUnlocked).length
                }
            }
        });
    } catch (error) {
        console.error("Error fetching creator profile:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve creator profile",
            error: error.message
        });
    }
};

module.exports = {
    uploadUserVideo,
    getVideosByUserId,
    getVideoById,
    updateCreatorStatus,
    joinFanClub,
    leaveFanClub,
    toggleFavoriteVideo,
    getFavoriteVideos,
    checkFanClubStatus,
    getVideoProfile,
    getCreatorProfile
};