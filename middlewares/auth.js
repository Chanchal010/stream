const jwt = require("jsonwebtoken");
const User = require("../Models/auth/user/user.model");
const Admin = require("../Models/auth/admin/admin.model");

// Verify JWT token middleware for users
const verifyJwt = async (req, res, next) => {
    try {
        // Get token from authorization header
        const authHeader = req.headers.authorization;
        if (!authHeader) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "Authorization token is required"
            });
        }

        // Verify token
        let decoded;
        try {
            decoded = jwt.verify(authHeader, process.env.USER_ACCESS_TOKEN_SECRET);
        } catch (error) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "Invalid or expired token",
                error: error.message
            });
        }

        // Find user with this token
        const user = await User.findOne({ 
            _id: decoded.id
        }).select("-password -originalPassword");

        if (!user) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "User not found or token invalidated"
            });
        }

        // Attach user to request object
        req.user = user;
        req.token = authHeader;
        
        next();
    } catch (error) {
        console.error("JWT verification error:", error);
        return res.status(401).json({
            status: false,
            credentials: false,
            message: "Authentication failed",
            error: error.message
        });
    }
};

// Verify JWT token middleware for admins
const verifyAdminJwt = async (req, res, next) => {
    try {
        // Get token from authorization header
        const authHeader = req.headers.authorization;
        if (!authHeader) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "Authorization token is required"
            });
        }

        // Verify token
        let decoded;
        try {
            decoded = jwt.verify(authHeader, process.env.ADMIN_ACCESS_TOKEN_SECRET || "admin-secret-key");
        } catch (error) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "Invalid or expired token",
                error: error.message
            });
        }

        // Check if token has admin role
        if (!decoded.role || decoded.role !== "admin") {
            return res.status(403).json({
                status: false,
                credentials: false,
                message: "Access denied: Admin privileges required"
            });
        }

        // Find admin with this token
        const admin = await Admin.findOne({ 
            _id: decoded.id
        }).select("-password -originalPassword");

        if (!admin) {
            return res.status(401).json({
                status: false,
                credentials: false,
                message: "Admin not found or token invalidated"
            });
        }

        // Attach admin to request object
        req.admin = admin;
        req.token = authHeader;
        
        next();
    } catch (error) {
        console.error("Admin JWT verification error:", error);
        return res.status(401).json({
            status: false,
            credentials: false,
            message: "Admin authentication failed",
            error: error.message
        });
    }
};

module.exports = {
    verifyJwt,
    verifyAdminJwt
}; 