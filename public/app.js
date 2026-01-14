// SVG Slide Editor - Frontend Application

let svgEditor = null;
let svgCanvas = null;
let currentFolder = '';
let slides = [];
let currentSlideIndex = -1;
let isModified = false;
let isEditorReady = false;
let originalSvgContent = '';
let svgObserver = null;  // MutationObserver for detecting changes

// DOM Elements
const folderInput = document.getElementById('folder-input');
const loadFolderBtn = document.getElementById('load-folder-btn');
const slidesContainer = document.getElementById('slides-container');
const saveBtn = document.getElementById('save-btn');
const reloadBtn = document.getElementById('reload-btn');
const editorContainer = document.getElementById('editor-container');
const welcomeScreen = document.getElementById('welcome-screen');
const editorStatus = document.getElementById('editor-status');
const currentFilename = document.getElementById('current-filename');
const statusText = document.getElementById('status-text');

// Initialize the application
async function init() {
  // Check for folder in URL params
  const params = new URLSearchParams(window.location.search);
  const folderParam = params.get('folder');

  if (folderParam) {
    folderInput.value = folderParam;
    await loadFolder(folderParam);
  }

  // Event listeners
  loadFolderBtn.addEventListener('click', () => loadFolder(folderInput.value));
  folderInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') loadFolder(folderInput.value);
  });

  saveBtn.addEventListener('click', saveCurrentSlide);
  reloadBtn.addEventListener('click', reloadCurrentSlide);

  // Keyboard shortcuts
  document.addEventListener('keydown', handleKeydown);
}

// Load folder and list slides
async function loadFolder(folderPath) {
  if (!folderPath.trim()) {
    showError('Please enter a folder path');
    return;
  }

  currentFolder = folderPath.trim();
  slidesContainer.innerHTML = '<div class="loading">Loading...</div>';

  try {
    const response = await fetch(`/api/slides?folder=${encodeURIComponent(currentFolder)}`);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Failed to load folder');
    }

    slides = data.slides;

    if (slides.length === 0) {
      slidesContainer.innerHTML = '<div class="loading">No SVG files found in this folder</div>';
      return;
    }

    renderSlideList();

    // Update URL
    const newUrl = `${window.location.pathname}?folder=${encodeURIComponent(currentFolder)}`;
    window.history.replaceState({}, '', newUrl);

    // Load the first slide
    await selectSlide(0);

  } catch (error) {
    console.error('Error loading folder:', error);
    slidesContainer.innerHTML = `<div class="error-message">${error.message}</div>`;
  }
}

// Render the slide list in sidebar
function renderSlideList() {
  slidesContainer.innerHTML = slides.map((slide, index) => {
    const slideNum = index + 1;
    const displayName = slide.name.replace(/^slide\d+[_-]?/i, '') || `Slide ${slideNum}`;
    return `
      <div class="slide-item ${index === currentSlideIndex ? 'active' : ''}"
           data-index="${index}">
        <span class="slide-number">${slideNum}</span>
        <span class="slide-name">${displayName}</span>
      </div>
    `;
  }).join('');

  // Add click handlers
  slidesContainer.querySelectorAll('.slide-item').forEach(item => {
    item.addEventListener('click', () => {
      const index = parseInt(item.dataset.index);
      selectSlide(index);
    });
  });
}

// Select and load a slide
async function selectSlide(index) {
  if (index < 0 || index >= slides.length) return;

  // Auto-save if there are unsaved changes
  if (isModified && currentSlideIndex !== -1) {
    await saveCurrentSlide();
  }

  currentSlideIndex = index;
  const slide = slides[index];

  // Update UI
  renderSlideList();
  currentFilename.textContent = slide.filename;
  setStatus('Loading...');

  try {
    // Fetch SVG content
    const response = await fetch(`/api/slide?path=${encodeURIComponent(slide.path)}`);
    if (!response.ok) {
      throw new Error('Failed to load slide');
    }

    const svgContent = await response.text();
    originalSvgContent = svgContent;

    // Initialize editor if needed
    if (!isEditorReady) {
      await initEditor();
    }

    // Load SVG into editor
    await loadSvgIntoEditor(svgContent);

    // Track file modification time for external change detection
    await updateLastMtime(slide.path);
    startFileWatcher();

    setModified(false);
    setStatus('Ready');

  } catch (error) {
    console.error('Error loading slide:', error);
    setStatus('Error loading slide', 'error');
  }
}

// Initialize SVG-edit
async function initEditor() {
  // Hide welcome screen, show editor
  welcomeScreen.style.display = 'none';
  editorContainer.style.display = 'block';
  editorStatus.style.display = 'flex';

  // Dynamically import the Editor
  const { default: Editor } = await import('/svgedit/Editor.js');

  svgEditor = new Editor(editorContainer);

  // Configure the editor
  svgEditor.setConfig({
    allowInitialUserOverride: true,
    extensions: [],
    noDefaultExtensions: true,  // Disable extensions to avoid loading errors
    userExtensions: [],
    noStorageOnLoad: true,
    // Set correct paths
    imgPath: '/svgedit/images',
    extPath: '/svgedit/extensions',
    // Disable some UI elements we don't need
    showRulers: true,
    baseUnit: 'px',
    snappingStep: 10,
    gridSnapping: false,
  });

  await svgEditor.init();

  // Get canvas reference
  svgCanvas = svgEditor.svgCanvas;

  isEditorReady = true;
}

// Set up MutationObserver to detect changes to the SVG content
function setupChangeObserver() {
  // Disconnect any existing observer
  if (svgObserver) {
    svgObserver.disconnect();
  }

  const svgContent = svgCanvas?.getSvgContent();
  if (!svgContent) return;

  svgObserver = new MutationObserver((mutations) => {
    if (!isEditorReady) return;

    // Filter out mutations that are just selection/cursor changes
    const significantChange = mutations.some(m =>
      m.type === 'childList' ||
      (m.type === 'attributes' && !['class', 'style'].includes(m.attributeName)) ||
      m.type === 'characterData'
    );

    if (significantChange) {
      setModified(true);
      triggerAutoSave();
    }
  });

  svgObserver.observe(svgContent, {
    childList: true,
    attributes: true,
    characterData: true,
    subtree: true
  });
}

// Debounced auto-save
let autoSaveTimeout = null;
const AUTO_SAVE_DELAY = 2000; // Save 2 seconds after last change

function triggerAutoSave() {
  // Clear any pending auto-save
  if (autoSaveTimeout) {
    clearTimeout(autoSaveTimeout);
  }

  // Schedule a new auto-save
  autoSaveTimeout = setTimeout(async () => {
    if (isModified && currentSlideIndex !== -1) {
      await saveCurrentSlide();
    }
  }, AUTO_SAVE_DELAY);
}

// Load SVG content into editor
async function loadSvgIntoEditor(svgContent) {
  if (!svgCanvas) return;

  try {
    // Clear current selection and editor state before loading new SVG
    svgCanvas.clearSelection();
    svgCanvas.setMode('select');

    // Parse SVG to extract dimensions
    const parser = new DOMParser();
    const svgDoc = parser.parseFromString(svgContent, 'image/svg+xml');
    const svgEl = svgDoc.documentElement;

    // Get dimensions from width/height attributes or viewBox
    let width = parseFloat(svgEl.getAttribute('width')) || 800;
    let height = parseFloat(svgEl.getAttribute('height')) || 600;

    // If no width/height, try to get from viewBox
    const viewBox = svgEl.getAttribute('viewBox');
    if (viewBox && (!svgEl.getAttribute('width') || !svgEl.getAttribute('height'))) {
      const vbParts = viewBox.split(/[\s,]+/).map(Number);
      if (vbParts.length === 4) {
        width = vbParts[2];
        height = vbParts[3];
      }
    }

    // Load the SVG
    await svgCanvas.setSvgString(svgContent);

    // Clear selection again after loading (in case setSvgString selected something)
    svgCanvas.clearSelection();

    // Set canvas resolution to match SVG dimensions
    svgCanvas.setResolution(width, height);

    // Update the canvas view
    svgEditor.updateCanvas();

    // Set up change detection observer for auto-save
    setupChangeObserver();

  } catch (error) {
    console.error('Error loading SVG into editor:', error);
    // Fallback: try with a clean SVG wrapper if parsing fails
    const cleanSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
      <text x="50" y="50" fill="red">Error loading SVG: ${error.message}</text>
    </svg>`;
    await svgCanvas.setSvgString(cleanSvg);
  }
}

// Save current slide
async function saveCurrentSlide() {
  if (currentSlideIndex === -1 || !svgCanvas) return;

  const slide = slides[currentSlideIndex];
  setStatus('Saving...');

  try {
    // Get current SVG from editor
    const svgContent = svgCanvas.getSvgString();

    const response = await fetch(`/api/slide?path=${encodeURIComponent(slide.path)}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'image/svg+xml',
      },
      body: svgContent,
    });

    if (!response.ok) {
      const data = await response.json();
      throw new Error(data.error || 'Failed to save');
    }

    originalSvgContent = svgContent;

    // Update mtime so our own save doesn't trigger a reload
    await updateLastMtime(slide.path);

    setModified(false);
    setStatus('Saved!', 'saved');

    // Reset status after a moment
    setTimeout(() => {
      if (!isModified) setStatus('Ready');
    }, 2000);

  } catch (error) {
    console.error('Error saving:', error);
    setStatus('Error saving', 'error');
  }
}

// Reload current slide (discard changes)
async function reloadCurrentSlide() {
  if (currentSlideIndex === -1) return;

  if (isModified) {
    const confirm = window.confirm('Discard unsaved changes?');
    if (!confirm) return;
  }

  // Re-select current slide to reload it
  isModified = false;
  await selectSlide(currentSlideIndex);
}

// Handle keyboard shortcuts
function handleKeydown(e) {
  // Ctrl+S or Cmd+S to save
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveCurrentSlide();
    return;
  }

  // Only handle navigation if not focused on input
  if (document.activeElement.tagName === 'INPUT' ||
      document.activeElement.tagName === 'TEXTAREA') {
    return;
  }

  // Arrow up/down to navigate slides
  if (e.key === 'ArrowUp' && currentSlideIndex > 0) {
    e.preventDefault();
    selectSlide(currentSlideIndex - 1);
  } else if (e.key === 'ArrowDown' && currentSlideIndex < slides.length - 1) {
    e.preventDefault();
    selectSlide(currentSlideIndex + 1);
  }
}

// UI Helper: Set modified state
function setModified(modified) {
  isModified = modified;
  saveBtn.disabled = !modified;

  // Update slide item in list
  const slideItems = slidesContainer.querySelectorAll('.slide-item');
  slideItems.forEach((item, index) => {
    if (index === currentSlideIndex) {
      item.classList.toggle('modified', modified);
    } else {
      item.classList.remove('modified');
    }
  });

  if (modified) {
    setStatus('Modified', 'modified');
  }
}

// UI Helper: Set status text
function setStatus(text, type = '') {
  statusText.textContent = text;
  statusText.className = 'status-text';
  if (type) {
    statusText.classList.add(type);
  }
}

// UI Helper: Show error
function showError(message) {
  alert(message);
}

// ========================================
// Folder Browser
// ========================================

const browseBtn = document.getElementById('browse-btn');
const folderBrowser = document.getElementById('folder-browser');
const browserClose = document.getElementById('browser-close');
const browserList = document.getElementById('browser-list');
const browserPathInput = document.getElementById('browser-path-input');
const browserUp = document.getElementById('browser-up');
const browserGo = document.getElementById('browser-go');

let currentBrowserPath = '';

// Open folder browser
browseBtn.addEventListener('click', async () => {
  folderBrowser.classList.add('open');
  // Start at home directory
  const info = await fetch('/api/info').then(r => r.json());
  await browseTo(info.homeDir);
});

// Close folder browser
browserClose.addEventListener('click', () => {
  folderBrowser.classList.remove('open');
});

// Close on backdrop click
folderBrowser.addEventListener('click', (e) => {
  if (e.target === folderBrowser) {
    folderBrowser.classList.remove('open');
  }
});

// Close on Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && folderBrowser.classList.contains('open')) {
    folderBrowser.classList.remove('open');
  }
});

// Navigate up
browserUp.addEventListener('click', async () => {
  const response = await fetch(`/api/browse?path=${encodeURIComponent(currentBrowserPath)}`);
  const data = await response.json();
  if (data.parent && data.parent !== currentBrowserPath) {
    await browseTo(data.parent);
  }
});

// Go to path
browserGo.addEventListener('click', () => {
  const path = browserPathInput.value.trim();
  if (path) {
    browseTo(path);
  }
});

browserPathInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    const path = browserPathInput.value.trim();
    if (path) {
      browseTo(path);
    }
  }
});

// Browse to a path
async function browseTo(path) {
  browserList.innerHTML = '<div class="browser-empty">Loading...</div>';
  browserPathInput.value = path;
  currentBrowserPath = path;

  try {
    const response = await fetch(`/api/browse?path=${encodeURIComponent(path)}`);
    const data = await response.json();

    if (!response.ok) {
      browserList.innerHTML = `<div class="browser-empty">Error: ${data.error}</div>`;
      return;
    }

    currentBrowserPath = data.current;
    browserPathInput.value = data.current;

    if (data.items.length === 0) {
      browserList.innerHTML = '<div class="browser-empty">No subfolders found</div>';
      return;
    }

    browserList.innerHTML = data.items.map(item => `
      <div class="browser-item ${item.hasSvg ? 'has-svg' : ''}" data-path="${item.path}">
        <span class="browser-item-icon">📁</span>
        <span class="browser-item-name">${item.name}</span>
        ${item.hasSvg ? '<span class="browser-item-badge">SVG</span>' : ''}
        ${item.hasSvg ? '<button class="browser-item-select" data-select-path="' + item.path + '">Select</button>' : ''}
      </div>
    `).join('');

    // Add click handlers
    browserList.querySelectorAll('.browser-item').forEach(item => {
      item.addEventListener('click', (e) => {
        // If clicking the select button, select this folder
        if (e.target.classList.contains('browser-item-select')) {
          selectBrowserFolder(e.target.dataset.selectPath);
          return;
        }
        // Otherwise, navigate into the folder
        browseTo(item.dataset.path);
      });
    });

  } catch (error) {
    browserList.innerHTML = `<div class="browser-empty">Error: ${error.message}</div>`;
  }
}

// Select a folder from the browser
function selectBrowserFolder(path) {
  folderInput.value = path;
  folderBrowser.classList.remove('open');
  loadFolder(path);
}

// ========================================
// File Change Detection (for LLM edits)
// ========================================

let lastKnownMtime = 0;
let fileWatchInterval = null;
const POLL_INTERVAL = 1500; // Check every 1.5 seconds

// Start watching the current file for external changes
function startFileWatcher() {
  stopFileWatcher();

  fileWatchInterval = setInterval(async () => {
    if (currentSlideIndex === -1 || !slides[currentSlideIndex]) return;

    // Don't check if user has unsaved local changes
    if (isModified) return;

    const slide = slides[currentSlideIndex];

    try {
      const response = await fetch(`/api/slide/mtime?path=${encodeURIComponent(slide.path)}`);
      if (!response.ok) return;

      const data = await response.json();

      // If file was modified externally since we last loaded it
      if (lastKnownMtime > 0 && data.mtime > lastKnownMtime) {
        console.log('External file change detected, reloading...');
        lastKnownMtime = data.mtime;

        // Reload the slide content
        const contentResponse = await fetch(`/api/slide?path=${encodeURIComponent(slide.path)}`);
        if (contentResponse.ok) {
          const svgContent = await contentResponse.text();
          originalSvgContent = svgContent;
          await loadSvgIntoEditor(svgContent);
          setStatus('Reloaded (external change)', 'saved');
          setTimeout(() => setStatus('Ready'), 2000);
        }
      }
    } catch (error) {
      // Silently ignore polling errors
    }
  }, POLL_INTERVAL);
}

// Stop watching
function stopFileWatcher() {
  if (fileWatchInterval) {
    clearInterval(fileWatchInterval);
    fileWatchInterval = null;
  }
}

// Update mtime after loading a slide
async function updateLastMtime(slidePath) {
  try {
    const response = await fetch(`/api/slide/mtime?path=${encodeURIComponent(slidePath)}`);
    if (response.ok) {
      const data = await response.json();
      lastKnownMtime = data.mtime;
    }
  } catch (error) {
    lastKnownMtime = 0;
  }
}

// Start the app
init();
