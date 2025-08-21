const Following = require("../../../Models/auth/user/following.model");
const User = require("../../../Models/auth/user/user.model");
const mongoose = require("mongoose");

/**
 * Follow a user
 */
const followUser = async (req, res) => {
    try {
        const followerId = req.user._id;
        const { userId } = req.body;

        if (!userId) {
            return res.status(400).json({
                status: 400,
                message: "User ID is required"
            });
        }

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        // Can't follow yourself
        if (followerId.toString() === userId) {
            return res.status(400).json({
                status: 400,
                message: "You cannot follow yourself"
            });
        }

        // Check if user to follow exists
        const userToFollow = await User.findById(userId)
            .select("username profilePicture isStreamCreator");

        if (!userToFollow) {
            return res.status(404).json({
                status: 404,
                message: "User not found"
            });
        }

        // Get follower data
        const followerUser = await User.findById(followerId)
            .select("username profilePicture isStreamCreator");

        // Check if already following
        const existingFollow = await Following.findOne({
            follower: followerId,
            following: userId
        });

        if (existingFollow) {
            if (existingFollow.isActive) {
                return res.status(400).json({
                    status: 400,
                    message: "You are already following this user"
                });
            } else {
                // Reactivate the follow
                existingFollow.isActive = true;
                existingFollow.followedAt = new Date();
                existingFollow.followerData = {
                    username: followerUser.username,
                    profilePicture: followerUser.profilePicture,
                    isStreamCreator: followerUser.isStreamCreator
                };
                existingFollow.followingData = {
                    username: userToFollow.username,
                    profilePicture: userToFollow.profilePicture,
                    isStreamCreator: userToFollow.isStreamCreator
                };
                await existingFollow.save();

                return res.status(200).json({
                    status: 200,
                    message: "Successfully followed user",
                    data: existingFollow
                });
            }
        }

        // Create new follow relationship
        const followRelation = new Following({
            follower: followerId,
            following: userId,
            followerData: {
                username: followerUser.username,
                profilePicture: followerUser.profilePicture,
                isStreamCreator: followerUser.isStreamCreator
            },
            followingData: {
                username: userToFollow.username,
                profilePicture: userToFollow.profilePicture,
                isStreamCreator: userToFollow.isStreamCreator
            }
        });

        await followRelation.save();

        // Update follower/following counts in user documents
        await User.findByIdAndUpdate(followerId, {
            $inc: { followingCount: 1 }
        });
        await User.findByIdAndUpdate(userId, {
            $inc: { followersCount: 1 }
        });

        return res.status(201).json({
            status: 201,
            message: "Successfully followed user",
            data: followRelation
        });

    } catch (error) {
        console.error("Error following user:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to follow user",
            error: error.message
        });
    }
};

/**
 * Unfollow a user
 */
const unfollowUser = async (req, res) => {
    try {
        const followerId = req.user._id;
        const { userId } = req.body;

        if (!userId) {
            return res.status(400).json({
                status: 400,
                message: "User ID is required"
            });
        }

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        // Find and deactivate the follow relationship
        const followRelation = await Following.findOne({
            follower: followerId,
            following: userId,
            isActive: true
        });

        if (!followRelation) {
            return res.status(400).json({
                status: 400,
                message: "You are not following this user"
            });
        }

        followRelation.isActive = false;
        await followRelation.save();

        // Update follower/following counts
        await User.findByIdAndUpdate(followerId, {
            $inc: { followingCount: -1 }
        });
        await User.findByIdAndUpdate(userId, {
            $inc: { followersCount: -1 }
        });

        return res.status(200).json({
            status: 200,
            message: "Successfully unfollowed user",
            data: followRelation
        });

    } catch (error) {
        console.error("Error unfollowing user:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to unfollow user",
            error: error.message
        });
    }
};

/**
 * Get user's followers
 */
const getUserFollowers = async (req, res) => {
    try {
        const { userId } = req.params;
        const { page = 1, limit = 20 } = req.query;

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        const skip = (page - 1) * limit;

        const followers = await Following.find({
            following: userId,
            isActive: true
        })
            .populate('follower', 'username profilePicture isStreamCreator')
            .sort({ followedAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));

        const totalFollowers = await Following.countDocuments({
            following: userId,
            isActive: true
        });

        return res.status(200).json({
            status: 200,
            message: "Followers retrieved successfully",
            data: {
                followers,
                totalFollowers,
                page: parseInt(page),
                totalPages: Math.ceil(totalFollowers / limit)
            }
        });

    } catch (error) {
        console.error("Error getting followers:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get followers",
            error: error.message
        });
    }
};

/**
 * Get user's following list
 */
const getUserFollowing = async (req, res) => {
    try {
        const { userId } = req.params;
        const { page = 1, limit = 20 } = req.query;

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        const skip = (page - 1) * limit;

        const following = await Following.find({
            follower: userId,
            isActive: true
        })
            .populate('following', 'username profilePicture isStreamCreator')
            .sort({ followedAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));

        const totalFollowing = await Following.countDocuments({
            follower: userId,
            isActive: true
        });

        return res.status(200).json({
            status: 200,
            message: "Following list retrieved successfully",
            data: {
                following,
                totalFollowing,
                page: parseInt(page),
                totalPages: Math.ceil(totalFollowing / limit)
            }
        });

    } catch (error) {
        console.error("Error getting following list:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get following list",
            error: error.message
        });
    }
};

/**
 * Check if user is following another user
 */
const checkFollowStatus = async (req, res) => {
    try {
        const followerId = req.user._id;
        const { userId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        const isFollowing = await Following.isFollowing(followerId, userId);

        return res.status(200).json({
            status: 200,
            message: "Follow status retrieved successfully",
            data: {
                isFollowing,
                followerId,
                userId
            }
        });

    } catch (error) {
        console.error("Error checking follow status:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to check follow status",
            error: error.message
        });
    }
};

/**
 * Get follow statistics for a user
 */
const getFollowStats = async (req, res) => {
    try {
        const { userId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(userId)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid user ID format"
            });
        }

        const followersCount = await Following.getFollowersCount(userId);
        const followingCount = await Following.getFollowingCount(userId);

        return res.status(200).json({
            status: 200,
            message: "Follow statistics retrieved successfully",
            data: {
                userId,
                followersCount,
                followingCount
            }
        });

    } catch (error) {
        console.error("Error getting follow stats:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to get follow statistics",
            error: error.message
        });
    }
};

module.exports = {
    followUser,
    unfollowUser,
    getUserFollowers,
    getUserFollowing,
    checkFollowStatus,
    getFollowStats
};
