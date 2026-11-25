require("dotenv").config();

const createApp = require("./app");
const pool = require("./db");

const PORT = process.env.PORT || 3000;

const app = createApp(pool);

app.listen(PORT, () => {
    console.log(`PayLink server is running on port ${PORT}`);
});