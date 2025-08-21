/**
 * Validation utilities
 */

const mongoose = require('mongoose');

/**
 * Validate if a string is a valid MongoDB ObjectId
 * @param {String} id - ID to validate
 * @returns {Boolean} - Whether the ID is valid
 */
function validateObjectId(id) {
    return mongoose.Types.ObjectId.isValid(id);
}

/**
 * Validate if a date string is valid
 * @param {String} dateString - Date string to validate
 * @returns {Boolean} - Whether the date is valid
 */
function validateDate(dateString) {
    const date = new Date(dateString);
    return !isNaN(date.getTime());
}

/**
 * Validate if a number is positive
 * @param {Number} num - Number to validate
 * @returns {Boolean} - Whether the number is positive
 */
function validatePositiveNumber(num) {
    return typeof num === 'number' && num > 0;
}

/**
 * Validate if a string is not empty
 * @param {String} str - String to validate
 * @returns {Boolean} - Whether the string is not empty
 */
function validateNonEmptyString(str) {
    return typeof str === 'string' && str.trim().length > 0;
}

module.exports = {
    validateObjectId,
    validateDate,
    validatePositiveNumber,
    validateNonEmptyString
};
