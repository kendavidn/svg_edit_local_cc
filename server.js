import express from 'express';
import { readdir, readFile, writeFile, stat } from 'fs/promises';
import { join, dirname, basename, extname } from 'path';
import { fileURLToPath } from 'url';
import { existsSync } from 'fs';
import { homedir } from 'os';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = 3000;

// Middleware
app.use(express.json({ limit: '50mb' }));
app.use(express.text({ type: 'image/svg+xml', limit: '50mb' }));

// Serve static files from public folder
app.use(express.static(join(__dirname, 'public')));

// Serve svgedit from node_modules
app.use('/svgedit', express.static(join(__dirname, 'node_modules/svgedit/dist/editor')));

// API: List SVG files in a folder
app.get('/api/slides', async (req, res) => {
  try {
    const folderPath = req.query.folder;

    if (!folderPath) {
      return res.status(400).json({ error: 'folder parameter required' });
    }

    // Resolve the folder path (can be relative to cwd or absolute)
    const resolvedPath = folderPath.startsWith('/')
      ? folderPath
      : join(process.cwd(), folderPath);

    if (!existsSync(resolvedPath)) {
      return res.status(404).json({ error: `Folder not found: ${folderPath}` });
    }

    const files = await readdir(resolvedPath);

    // Filter for SVG files and sort them
    const svgFiles = files
      .filter(f => extname(f).toLowerCase() === '.svg')
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const slides = svgFiles.map(filename => ({
      filename,
      path: join(folderPath, filename),
      name: basename(filename, '.svg')
    }));

    res.json({ folder: folderPath, slides });
  } catch (error) {
    console.error('Error listing slides:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Get SVG content
app.get('/api/slide', async (req, res) => {
  try {
    const filePath = req.query.path;

    if (!filePath) {
      return res.status(400).json({ error: 'path parameter required' });
    }

    const resolvedPath = filePath.startsWith('/')
      ? filePath
      : join(process.cwd(), filePath);

    if (!existsSync(resolvedPath)) {
      return res.status(404).json({ error: `File not found: ${filePath}` });
    }

    const content = await readFile(resolvedPath, 'utf-8');
    res.type('image/svg+xml').send(content);
  } catch (error) {
    console.error('Error reading slide:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Save SVG content
app.put('/api/slide', async (req, res) => {
  try {
    const filePath = req.query.path;

    if (!filePath) {
      return res.status(400).json({ error: 'path parameter required' });
    }

    const resolvedPath = filePath.startsWith('/')
      ? filePath
      : join(process.cwd(), filePath);

    // Get SVG content from body
    let svgContent = req.body;

    // If body is an object (JSON), extract the svg property
    if (typeof svgContent === 'object' && svgContent.svg) {
      svgContent = svgContent.svg;
    }

    if (!svgContent || typeof svgContent !== 'string') {
      return res.status(400).json({ error: 'SVG content required in request body' });
    }

    await writeFile(resolvedPath, svgContent, 'utf-8');

    console.log(`Saved: ${filePath}`);
    res.json({ success: true, path: filePath });
  } catch (error) {
    console.error('Error saving slide:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Check file modification time (for external change detection)
app.get('/api/slide/mtime', async (req, res) => {
  try {
    const filePath = req.query.path;

    if (!filePath) {
      return res.status(400).json({ error: 'path parameter required' });
    }

    const resolvedPath = filePath.startsWith('/')
      ? filePath
      : join(process.cwd(), filePath);

    if (!existsSync(resolvedPath)) {
      return res.status(404).json({ error: `File not found: ${filePath}` });
    }

    const stats = await stat(resolvedPath);
    res.json({
      path: filePath,
      mtime: stats.mtime.getTime()
    });
  } catch (error) {
    console.error('Error getting mtime:', error);
    res.status(500).json({ error: error.message });
  }
});

// API: Get current working directory info
app.get('/api/info', (req, res) => {
  res.json({
    cwd: process.cwd(),
    serverDir: __dirname,
    homeDir: homedir()
  });
});

// API: Browse directories
app.get('/api/browse', async (req, res) => {
  try {
    let dirPath = req.query.path || homedir();

    // Handle special paths
    if (dirPath === '~') {
      dirPath = homedir();
    } else if (dirPath.startsWith('~/')) {
      dirPath = join(homedir(), dirPath.slice(2));
    }

    // Resolve relative paths
    if (!dirPath.startsWith('/')) {
      dirPath = join(process.cwd(), dirPath);
    }

    if (!existsSync(dirPath)) {
      return res.status(404).json({ error: `Path not found: ${dirPath}` });
    }

    const entries = await readdir(dirPath);
    const items = [];

    for (const entry of entries) {
      // Skip hidden files/folders
      if (entry.startsWith('.')) continue;

      const fullPath = join(dirPath, entry);
      try {
        const stats = await stat(fullPath);
        if (stats.isDirectory()) {
          // Check if this directory contains SVG files
          const subEntries = await readdir(fullPath).catch(() => []);
          const hasSvg = subEntries.some(f => extname(f).toLowerCase() === '.svg');

          items.push({
            name: entry,
            path: fullPath,
            type: 'directory',
            hasSvg
          });
        }
      } catch (e) {
        // Skip entries we can't access
      }
    }

    // Sort directories alphabetically
    items.sort((a, b) => a.name.localeCompare(b.name));

    res.json({
      current: dirPath,
      parent: dirname(dirPath),
      items
    });
  } catch (error) {
    console.error('Error browsing:', error);
    res.status(500).json({ error: error.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n🎨 SVG Slide Editor running at http://localhost:${PORT}`);
  console.log(`\nUsage: Open a folder by adding ?folder=path/to/slides`);
  console.log(`Example: http://localhost:${PORT}?folder=lessons/linear_regression\n`);
});
