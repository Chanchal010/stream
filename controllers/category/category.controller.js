const Category = require('../../Models/category/category.model');

/**
 * Create a new category
 * @route POST /api/v1/category
 * @access Private - Admin only
 */
const createCategory = async (req, res) => {
    try {
        const { name } = req.body;

        if (!name) {
            return res.status(400).json({
                status: 400,
                message: "Category name is required"
            });
        }

        // Check if category already exists
        const existingCategory = await Category.findOne({ name: { $regex: new RegExp(`^${name}$`, 'i') } });
        if (existingCategory) {
            return res.status(400).json({
                status: 400,
                message: "Category already exists"
            });
        }

        // Create new category
        const category = await Category.create({
            name,
            isActive: true
        });

        return res.status(201).json({
            status: 201,
            message: "Category created successfully",
            data: category
        });
    } catch (error) {
        console.error("Create category error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to create category",
            error: error.message
        });
    }
};

/**
 * Get all categories
 * @route GET /api/v1/category
 * @access Public
 */
const getAllCategories = async (req, res) => {
    try {
        // Get query parameters for filtering
        const { isActive } = req.query;
        
        // Build filter based on query parameters
        const filter = {};
        if (isActive !== undefined) {
            filter.isActive = isActive === 'true';
        }

        // Get all categories with optional filter
        const categories = await Category.find(filter).sort({ createdAt: -1 });

        return res.status(200).json({
            status: 200,
            message: "Categories retrieved successfully",
            count: categories.length,
            data: categories
        });
    } catch (error) {
        console.error("Get categories error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve categories",
            error: error.message
        });
    }
};

/**
 * Get category by ID
 * @route GET /api/v1/category/:id
 * @access Public
 */
const getCategoryById = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if ID is valid
        if (!id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid category ID format"
            });
        }

        // Find category by ID
        const category = await Category.findById(id);
        
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Category not found"
            });
        }

        return res.status(200).json({
            status: 200,
            message: "Category retrieved successfully",
            data: category
        });
    } catch (error) {
        console.error("Get category by ID error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to retrieve category",
            error: error.message
        });
    }
};

/**
 * Update category by ID
 * @route PUT /api/v1/category/:id
 * @access Private - Admin only
 */
const updateCategory = async (req, res) => {
    try {
        const { id } = req.params;
        const { name, isActive } = req.body;

        // Check if ID is valid
        if (!id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid category ID format"
            });
        }

        // Find category by ID
        const category = await Category.findById(id);
        
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Category not found"
            });
        }

        // If name is being updated, check if it already exists
        if (name && name !== category.name) {
            const existingCategory = await Category.findOne({ 
                name: { $regex: new RegExp(`^${name}$`, 'i') },
                _id: { $ne: id }
            });
            
            if (existingCategory) {
                return res.status(400).json({
                    status: 400,
                    message: "Category name already exists"
                });
            }
        }

        // Update category
        const updatedCategory = await Category.findByIdAndUpdate(
            id,
            { 
                name: name || category.name,
                isActive: isActive !== undefined ? isActive : category.isActive
            },
            { new: true }
        );

        return res.status(200).json({
            status: 200,
            message: "Category updated successfully",
            data: updatedCategory
        });
    } catch (error) {
        console.error("Update category error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to update category",
            error: error.message
        });
    }
};

/**
 * Delete category by ID (soft delete by setting isActive to false)
 * @route DELETE /api/v1/category/:id
 * @access Private - Admin only
 */
const deleteCategory = async (req, res) => {
    try {
        const { id } = req.params;

        // Check if ID is valid
        if (!id.match(/^[0-9a-fA-F]{24}$/)) {
            return res.status(400).json({
                status: 400,
                message: "Invalid category ID format"
            });
        }

        // Find category by ID
        const category = await Category.findById(id);
        
        if (!category) {
            return res.status(404).json({
                status: 404,
                message: "Category not found"
            });
        }

        // Soft delete by updating isActive to false
        const deletedCategory = await Category.findByIdAndUpdate(
            id,
            { isActive: false },
            { new: true }
        );

        return res.status(200).json({
            status: 200,
            message: "Category deleted successfully",
            data: deletedCategory
        });
    } catch (error) {
        console.error("Delete category error:", error);
        return res.status(500).json({
            status: 500,
            message: "Failed to delete category",
            error: error.message
        });
    }
};

module.exports = {
    createCategory,
    getAllCategories,
    getCategoryById,
    updateCategory,
    deleteCategory
};
