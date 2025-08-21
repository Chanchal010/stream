const Admin = require("../../../Models/auth/admin/admin.model");
const jwt = require("jsonwebtoken");
const User = require("../../../Models/auth/user/user.model");

// Get admin data by token
const getTokenData = async (token) => {
    try {
        // Get admin secret key
        const ADMIN_SECRET_KEY = process.env.ADMIN_ACCESS_TOKEN_SECRET || "admin-secret-key";
        
        // Verify token first
        const decoded = jwt.verify(token, ADMIN_SECRET_KEY);
        if (!decoded || !decoded.id) {
            return null;
        }
        
        // Find admin by ID
        const adminData = await Admin.findById(decoded.id).exec();
        return adminData;
    } catch (error) {
        console.error("Admin token validation error:", error.message);
        return null;
    }
};

// Generate JWT token for admin
const generateToken = (admin) => {
    const ADMIN_SECRET_KEY = process.env.ADMIN_ACCESS_TOKEN_SECRET || "admin-secret-key";
    console.log("Generating admin token with secret:", ADMIN_SECRET_KEY.substring(0, 5) + "...");
    
    const token = jwt.sign(
        { id: admin._id, email: admin.email, role: "admin" },
        ADMIN_SECRET_KEY,
        { expiresIn: '7d' }
    );
    
    console.log("Generated token:", token.substring(0, 15) + "...");
    return token;
};

// Verify JWT token
const verifyToken = (token) => {
    try {
        const ADMIN_SECRET_KEY = process.env.ADMIN_ACCESS_TOKEN_SECRET || "admin-secret-key";
        return jwt.verify(token, ADMIN_SECRET_KEY);
    } catch (error) {
        console.error("Admin token verification error:", error.message);
        return null;
    }
};

// Register new admin
const registerAdmin = async (req, res) => {
    try {
        const { name, email, password } = req.body;

        if (!name || !email || !password) {
            return res.status(400).json({
                status: 400,
                message: "All fields are required"
            });
        }

        const existingAdmin = await Admin.findOne({ email });
        if (existingAdmin) {
            return res.status(400).json({
                status: 400,
                message: "Admin with this email already exists"
            });
        }

        // Create admin - password hashing is handled by the model
        const admin = await Admin.create({
            name,
            email,
            password
        });

        // Generate token for the new admin
        const token = generateToken(admin);
        
        // Save token to admin
        admin.token = token;
        await admin.save();

        const createdAdmin = await Admin.findById(admin._id)
            .select("-password -originalPassword");

        return res.status(201).json({
            status: 201,
            message: "Admin created successfully",
            data: {
                ...createdAdmin.toObject(),
                token
            }
        });

    } catch (error) {
        console.error("Admin registration error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to register admin",
            error: error.message
        });
    }
};

// Admin login
const loginAdmin = async (req, res) => {
    try {
        console.log("Admin login attempt:", req.body.email);
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                status: 400,
                message: "Email and password are required"
            });
        }

        // Find admin with email
        const admin = await Admin.findOne({ email });
        if (!admin) {
            console.log("Admin not found with email:", email);
            return res.status(401).json({
                status: 401,
                message: "Invalid credentials"
            });
        }

        // Verify password using the model's comparePassword method
        const isPasswordValid = await admin.comparePassword(password);
        if (!isPasswordValid) {
            console.log("Invalid password for admin:", email);
            return res.status(401).json({
                status: 401,
                message: "Invalid credentials"
            });
        }

        // Verify existing token or generate new one
        let token = admin.token;
        if (!token || !verifyToken(token)) {
            // Token doesn't exist or is invalid, generate a new one
            console.log("Generating new token for admin:", email);
            token = generateToken(admin);
            admin.token = token;
            await admin.save();
        } else {
            console.log("Using existing valid token for admin:", email);
        }

        // Get admin data without sensitive fields
        const loggedInAdmin = await Admin.findById(admin._id)
            .select("-password -originalPassword");
        
        console.log("Admin login successful:", email);
        return res.status(200).json({
            status: 200,
            message: "Login successful",
            data: {
                ...loggedInAdmin.toObject(),
                token
            }
        });

    } catch (error) {
        console.error("Admin login error:", error);
        return res.status(500).json({
            status: 500,
            message: "Login failed",
            error: error.message
        });
    }
};

// Admin logout
const logoutAdmin = async (req, res) => {
    try {
        // Remove the token from the database
        await Admin.findByIdAndUpdate(
            req.admin._id,
            { $unset: { token: 1 } }
        );
        
        return res.status(200).json({
            status: 200,
            message: "Logout successful"
        });
    } catch (error) {
        console.error("Admin logout error:", error);
        return res.status(500).json({
            status: 500,
            message: "Logout failed",
            error: error.message
        });
    }
};

// Get admin profile
const getAdminProfile = async (req, res) => {
    try {
        const adminId = req.admin._id; // Admin ID is attached to req by verifyAdminJwt middleware

        const admin = await Admin.findById(adminId)
            .select("-password -originalPassword");
            
        return res.status(200).json({
            status: 200,
            message: "Admin profile retrieved successfully",
            data: admin
        });
    } catch (error) {
        console.error("Error retrieving admin profile:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve admin profile",
            error: error.message
        });
    }
};

// Update video price (admin only)
const updateVideoPrice = async (req, res) => {
    try {
        const { videoId, priceDiamonds } = req.body;

        if (!videoId || !priceDiamonds) {
            return res.status(400).json({
                status: 400,
                message: "Video ID and price in diamonds are required"
            });
        }

        // Validate price is a positive number
        const price = parseInt(priceDiamonds);
        if (isNaN(price) || price < 0) {
            return res.status(400).json({
                status: 400,
                message: "Price must be a positive number"
            });
        }

        // Find the video
        const Video = require("../../../Models/auth/user/video.model");
        const video = await Video.findById(videoId);
        if (!video) {
            return res.status(404).json({
                status: 404,
                message: "Video not found"
            });
        }

        // Update the price
        video.priceDiamonds = price;
        await video.save();

        return res.status(200).json({
            status: 200,
            message: "Video price updated successfully",
            data: {
                videoId: video._id,
                title: video.title,
                priceDiamonds: video.priceDiamonds
            }
        });
    } catch (error) {
        console.error("Error updating video price:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update video price",
            error: error.message
        });
    }
};

// Get all videos (admin only)
const getAllVideos = async (req, res) => {
    try {
        const { page = 1, limit = 20 } = req.query;
        const skip = (page - 1) * limit;
        
        const Video = require("../../../Models/auth/user/video.model");
        const videos = await Video.find({})
            .populate("userId", "username email")
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(parseInt(limit));
            
        const total = await Video.countDocuments({});
        
        return res.status(200).json({
            status: 200,
            message: "Videos retrieved successfully",
            data: {
                videos,
                pagination: {
                    total,
                    page: parseInt(page),
                    pages: Math.ceil(total / limit)
                }
            }
        });
    } catch (error) {
        console.error("Error retrieving videos:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve videos",
            error: error.message
        });
    }
};


const getAllUsers = async (req, res) => {
    try {
        const { 
            page = 1, 
            limit = 20, 
            sort = 'createdAt', 
            order = 'desc',
            search
        } = req.query;

        // Build query for search
        const query = {};
        if (search) {
            query.$or = [
                { username: new RegExp(search, 'i') },
                { email: new RegExp(search, 'i') },
                { phoneNumber: new RegExp(search, 'i') }
            ];
        }

        // Calculate skip for pagination
        const skip = (parseInt(page) - 1) * parseInt(limit);

        // Build sort object
        const sortObj = {};
        sortObj[sort] = order === 'desc' ? -1 : 1;

        // Get users with pagination - excluding only passwords
        const users = await User.find(query)
            .select('-password -originalPassword')
            .sort(sortObj)
            .skip(skip)
            .limit(parseInt(limit));

        // Get total count
        const total = await User.countDocuments(query);

        return res.status(200).json({
            status: 200,
            message: "Users retrieved successfully",
            data: {
                length: users.length,
                users,
                pagination: {
                    total,
                    page: parseInt(page),
                    pages: Math.ceil(total / parseInt(limit)),
                    limit: parseInt(limit),
                    hasMore: skip + users.length < total
                }
            }
        });

    } catch (error) {
        console.error("Error retrieving users:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve users",
            error: error.message
        });
    }
};


module.exports = {
    registerAdmin,
    loginAdmin,
    logoutAdmin,
    getAdminProfile,
    updateVideoPrice,
    getAllVideos,
    getAllUsers,
    getTokenData
}; 