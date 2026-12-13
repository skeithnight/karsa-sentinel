# E-Commerce Checkout Flow

Target URL: http://localhost:3000/login

## Scenario 1: Login, Add Item to Cart, and Verify Cart Badge
Given user navigates to "http://localhost:3000/login"
When user enters "standard_user" into username
And user enters "secret_sauce" into password
And user clicks "Login"
Then user should be redirected to "/inventory"
When user clicks "Add to cart" on "Sauce Labs Backpack"
Then cart badge displays "1"
