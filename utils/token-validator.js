const jwt = require('jsonwebtoken');

/**
 * Utility to validate and decode JWT tokens
 * 
 * Usage: node token-validator.js <token>
 */

const validateToken = (token, secret) => {
    try {
        const decoded = jwt.verify(token, secret);
        return {
            valid: true,
            decoded
        };
    } catch (error) {
        return {
            valid: false,
            error: error.message
        };
    }
};

// If called directly from command line
if (require.main === module) {
    const token = process.argv[2];
    
    if (!token) {
        console.log('Please provide a token as an argument');
        process.exit(1);
    }
    
    // Try with admin secret
    const adminSecret = process.env.ADMIN_ACCESS_TOKEN_SECRET || 'admin-secret-key';
    console.log('\nTrying with ADMIN_ACCESS_TOKEN_SECRET:', adminSecret.substring(0, 5) + '...');
    const adminResult = validateToken(token, adminSecret);
    
    if (adminResult.valid) {
        console.log('✅ Valid admin token!');
        console.log('Decoded payload:', adminResult.decoded);
    } else {
        console.log('❌ Invalid admin token:', adminResult.error);
    }
    
    // Try with user secret
    const userSecret = process.env.USER_ACCESS_TOKEN_SECRET;
    if (userSecret) {
        console.log('\nTrying with USER_ACCESS_TOKEN_SECRET:', userSecret.substring(0, 5) + '...');
        const userResult = validateToken(token, userSecret);
        
        if (userResult.valid) {
            console.log('✅ Valid user token!');
            console.log('Decoded payload:', userResult.decoded);
        } else {
            console.log('❌ Invalid user token:', userResult.error);
        }
    } else {
        console.log('\n❌ USER_ACCESS_TOKEN_SECRET not set');
    }
}

module.exports = {
    validateToken
}; 