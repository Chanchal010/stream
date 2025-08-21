// // 3rd-party module
// const jwt = require("jsonwebtoken");

// const UserController = require("../controllers/auth/user/user.controller");
// const AdminController = require("../controllers/auth/admin/admin.controller");

// let user = {};

// //Middleware
// const permission = [
//   // Admin
//   {
//     url: "/admin/register",
//   },
//   {
//     url: "/admin/login",
//   },


//   // User
//   {
//     url: "/user/register",
//   },
//   {
//     url: "/user/login",
//   },
//   {
//     url: "/user/forgot-password",
//   },
//   {
//     url: "/user/categories",
//   },
//   {
//     url: "/user/categories/:id",
//   },
  
//   // Gift Categories - fixed to match the actual route path
//   {
//     url: "/gift-category/active",
//   },
  
//   // Gifts
//   {
//     url: "/gift/active",
//   },
//   {
//     url: "/gift/category/:categoryId",
//   },
  
//   // Price
//   {
//     url: "/price/active",
//   },
// ];

// // JWT secret keys
// const USER_JWT_SECRET = process.env.USER_ACCESS_TOKEN_SECRET;
// const ADMIN_JWT_SECRET = process.env.ADMIN_ACCESS_TOKEN_SECRET || "admin-secret-key";

// // Verify JWT token
// const verifyUserToken = (token) => {
//   try {
//     return jwt.verify(token, USER_JWT_SECRET);
//   } catch (error) {
//     return null;
//   }
// };

// // Verify Admin JWT token
// const verifyAdminToken = (token) => {
//   try {
//     return jwt.verify(token, ADMIN_JWT_SECRET);
//   } catch (error) {
//     return null;
//   }
// };

// // Helper function to get the clean URL path
// const getCleanUrlPath = (url) => {
//   // Remove any query parameters
//   let path = url.split('?')[0];
  
//   // Ensure we're only looking at the path part after /api/v1/
//   if (path.includes('/api/v1/')) {
//     path = path.split('/api/v1/')[1];
//   }
  
//   return path;
// };

// // Helper function to check if URL matches a route pattern
// const matchesRoutePattern = (pattern, url) => {
//   // Extract the route path from the full URL
//   const urlPath = getCleanUrlPath(url);
  
//   // Exact match
//   if (pattern === urlPath) {
//     return true;
//   }
  
//   // Check for pattern with parameters
//   if (pattern.includes(':')) {
//     // Convert route pattern to regex
//     const regexPattern = pattern
//       .replace(/\//g, '\\/') // Escape forward slashes
//       .replace(/:\w+/g, '([^/]+)'); // Replace :id with a capture group
    
//     const regex = new RegExp(`^${regexPattern}$`);
//     const isMatch = regex.test(urlPath);
//     return isMatch;
//   }
  
//   return false;
// };

// // Check if route is for admin
// const isAdminRoute = (url) => {
//   const path = getCleanUrlPath(url);
//   return path.startsWith('admin');
// };

// user.middleware = async (req, res, next) => {
//   // Skip middleware for routes that have their own authentication
//   const path = getCleanUrlPath(req.url);
  
//   // Skip middleware for specific routes that handle their own auth
//   if (path === 'gift-category' || 
//       path.startsWith('gift-category/') || 
//       path === 'gift' || 
//       path.startsWith('gift/') || 
//       path === 'price' || 
//       path.startsWith('price/') || 
//       path === 'wallet' || 
//       path.startsWith('wallet/') ||
//       path === 'admin' ||
//       path.startsWith('admin/')) {
//     return next();
//   }
  
//   // Check if the route is public
//   const isPublicRoute = permission.some(item => matchesRoutePattern(item.url, req.url));
//   if (isPublicRoute) {
//     return next();
//   }

//   // Check for authorization header
//   if (!req.headers.authorization) {
//     return res.status(401).json({
//       status: false,
//       credentials: false,
//       message: "A token is required for authentication",
//     });
//   }

//   const authorization = req.headers.authorization;

//   // Check if it's an admin route
//   if (isAdminRoute(req.url)) {
//     // Verify admin token
//     const decodedToken = verifyAdminToken(authorization);
//     if (!decodedToken) {
//       return res.status(401).json({
//         status: false,
//         credentials: false,
//         message: "Invalid admin token",
//       });
//     }

//     // Get admin data
//     try {
//       const adminData = await AdminController.getTokenData(authorization);

//       if (!adminData) {
//         return res.status(401).json({
//           status: false,
//           credentials: false,
//           message: "Admin not found or token invalidated",
//         });
//       }

//       // Attach admin data to request object
//       req.admin = adminData;
//       req.token = authorization;

//       return next();
//     } catch (error) {
//       console.log(error);
//       return res.status(500).json({
//         status: false,
//         credentials: false,
//         message: "Admin authentication error",
//         error: error.message
//       });
//     }
//   } else {
//     // For user routes
//     // Verify user token
//     const decodedToken = verifyUserToken(authorization);
//     if (!decodedToken) {
//       return res.status(401).json({
//         status: false,
//         credentials: false,
//         message: "Invalid user token",
//       });
//     }

//     // Get user data
//     try {
//       const userData = await UserController.getTokenData(authorization);

//       // If user data exists and is valid
//       if (userData && userData != null) {
//         userData.password = null;
//         userData.token = null;

//         // Attach user data to request object
//         req.user = userData;
//         req.token = authorization;

//         return next();
//       }

//       // If no valid user data found
//       return res.status(401).json({
//         status: false,
//         credentials: false,
//         message: "User not found or token invalidated",
//       });
//     } catch (error) {
//       console.log(error);
//       return res.status(500).json({
//         status: false,
//         credentials: false,
//         message: "User authentication error",
//         error: error.message
//       });
//     }
//   }
// };

// module.exports = user;


