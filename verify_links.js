const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio'); // You might not have cheerio installed, so I'll use regex for simplicity if you prefer, but let's try a simple regex approach to avoid dependencies if possible, or just standard read.
// Actually, I'll use simple regex to find hrefs to avoid dependency issues if node_modules aren't set up.

const filesToCheck = [
    'd:\\College Projects and Portfolio\\New folder\\Portfolio\\index.html',
    'd:\\College Projects and Portfolio\\New folder\\Portfolio\\certifications.html'
];

const projectRoot = 'd:\\College Projects and Portfolio\\New folder\\Portfolio';

filesToCheck.forEach(filePath => {
    console.log(`Checking ${filePath}...`);
    try {
        const content = fs.readFileSync(filePath, 'utf8');
        // Regex to find href="..."
        const regex = /href=["']([^"']+)["']/g;
        let match;
        
        while ((match = regex.exec(content)) !== null) {
            const link = match[1];
            
            // Ignore external links, anchors, and mailto
            if (link.startsWith('http') || link.startsWith('#') || link.startsWith('mailto:')) {
                continue;
            }

            // Resolve local path
            const absolutePath = path.resolve(projectRoot, link);
            
            if (fs.existsSync(absolutePath)) {
                console.log(`[OK] ${link}`);
            } else {
                console.error(`[MISSING] ${link} (resolved to: ${absolutePath})`);
            }
        }
    } catch (err) {
        console.error(`Error reading ${filePath}: ${err.message}`);
    }
});
