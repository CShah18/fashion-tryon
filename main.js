import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';

// ==========================================================================
// APPLICATION STATE
// ==========================================================================
const state = {
  // Tracker State
  poseLandmarker: null,
  isTrackingActive: false,
  isCalibrated: false,
  fps: 0,
  lastFrameTime: performance.now(),
  mirrored: true,
  showSkeleton: false,
  demoMode: false,
  enableOcclusion: true,
  showOccluderDebug: true, // Default to true in Editor
  occluderModel: null,
  vtoMode: false,          // Default: Playground Editor Mode
  controls: null,          // OrbitControls instance
  transformControls: null, // TransformControls instance
  gizmoMode: 'translate',  // Active gizmo mode ('translate', 'rotate', 'scale', 'none')
  gridHelper: null,        // Reference grid mesh
  axesHelper: null,        // Coordinate axes helper
  showGrid: true,          // Grid visibility state
  loadedAssetName: 'HUDIJS PA DETALJAM.glb', // Default loaded asset filename
  
  // ThreeJS State
  scene: null,
  camera: null,
  renderer: null,
  hoodieGroup: null,
  hoodieModel: null,
  hoodieBaseScale: null,  // Normalized base scale factor of the loaded garment model
  occluderBaseScale: null, // Base scale factor of the body occluder model
  trackingFilters: {
    pos: [null, null, null],
    rot: [null, null, null, null],
    scale: [null, null, null]
  },
  
  // Fit Adjustment Parameters
  offsets: {
    scale: 1.0,          // User multiplier
    heightShift: 0.0,    // vertical offset (ThreeJS units) - aligned at zero collar
    depthShift: -0.05,   // depth offset (ThreeJS units) - default alignment depth
    pitch: 0.0,          // manual tilt (radians)
    yaw: 0.0             // manual turn (radians)
  },
  
  // Smoothing target states (for Lerp)
  targetPosition: new THREE.Vector3(),
  targetScale: new THREE.Vector3(1, 1, 1),
  targetQuaternion: new THREE.Quaternion(),
  trackingFound: false,

  // Style Parameters
  activeStyle: 'fabric', // 'fabric', 'glass', 'hologram', 'wireframe'
  activeColor: '#ff2e93',
  opacity: 1.0,

  // Stream Info
  videoStream: null,
  currentDeviceId: ''
};

// Lerp factor for smooth movement (smaller = smoother, larger = faster)
const LERP_FACTOR = 0.15;
const SLERP_FACTOR = 0.12;

// Model Dimensions (auto-computed on load)
let modelBounds = {
  width: 1.0,
  height: 1.0,
  depth: 1.0,
  center: new THREE.Vector3()
};

let occluderBounds = {
  width: 1.0,
  height: 1.0,
  depth: 1.0,
  center: new THREE.Vector3()
};

// DOM References
const elements = {
  video: document.getElementById('webcam'),
  viewportContainer: document.getElementById('viewport-container'),
  threeCanvas: document.getElementById('three-canvas'),
  debugCanvas: document.getElementById('skeleton-debug-canvas'),
  debugCtx: document.getElementById('skeleton-debug-canvas').getContext('2d'),
  loaderScreen: document.getElementById('loading-screen'),
  loaderStatus: document.getElementById('loader-status'),
  loaderProgress: document.getElementById('loader-progress'),
  trackingStatusBadge: document.getElementById('tracking-status'),
  fpsCounter: document.getElementById('fps-counter'),
  fitPrompt: document.getElementById('fit-prompt'),
  promptText: document.getElementById('prompt-text'),
  calibrationOverlay: document.getElementById('calibration-overlay'),
  headerBadges: document.getElementById('header-badges'),
  
  // Buttons & Controls
  btnMirror: document.getElementById('btn-mirror'),
  btnShutter: document.getElementById('btn-shutter'),
  btnDebug: document.getElementById('btn-debug'),
  cameraSelect: document.getElementById('camera-select'),
  viewportHud: document.getElementById('viewport-hud'),
  
  // Gallery
  galleryShelf: document.getElementById('gallery-shelf'),
  floatingGallery: document.getElementById('floating-gallery'),
  
  // Lightbox
  lightbox: document.getElementById('lightbox'),
  lightboxImg: document.getElementById('lightbox-img'),
  btnCloseLightbox: document.getElementById('btn-lightbox-close'),
  btnDownload: document.getElementById('btn-download'),
  btnDeleteSnap: document.getElementById('btn-delete-snap'),
  
  // Floating Toolbar controls
  statusDot: document.getElementById('status-dot'),
  statusModeText: document.getElementById('status-mode-text'),
  btnToggleGrid: document.getElementById('btn-toggle-grid'),
  btnToggleBodyMesh: document.getElementById('btn-toggle-body-mesh'),
  btnResetView: document.getElementById('btn-reset-view'),
  btnGizmoTranslate: document.getElementById('btn-gizmo-translate'),
  btnGizmoRotate: document.getElementById('btn-gizmo-rotate'),
  btnGizmoScale: document.getElementById('btn-gizmo-scale'),
  btnGizmoNone: document.getElementById('btn-gizmo-none'),
  btnToggleVTO: document.getElementById('btn-toggle-vto'),
  editorActionsContainer: document.getElementById('toolbar-editor-actions'),
  
  // GLB Upload Elements in Toolbar
  inputUploadGlb: document.getElementById('upload-glb'),
  btnUploadGlb: document.getElementById('btn-upload-glb'),
  activeModelInfo: document.getElementById('active-model-info'),
  activeModelName: document.getElementById('active-model-name'),
  btnClearModel: document.getElementById('btn-clear-model'),
  btnResetTransform: document.getElementById('btn-reset-transform'),
  toolbarLoading: document.getElementById('toolbar-loading'),
  gizmoSeparator: document.getElementById('gizmo-separator')
};

// ==========================================================================
// INITIALIZATION
// ==========================================================================

async function init() {
  updateLoader('Initializing camera list...', 15);
  await setupCameraList();
  
  updateLoader('Loading pose tracking models...', 40);
  await initMediaPipe();
  
  updateLoader('Loading 3D garment model...', 65);
  initThreeJS();
  await loadHoodieModel();
  
  updateLoader('Loading body occluder...', 80);
  await loadOccluderModel();
  
  updateLoader('Finishing environment...', 90);
  bindEvents();
  loadSavedSnapshots();
  
  // Initialize default view to Playground Editor Mode
  startPlaygroundMode();
  
  // Start loop
  updateLoader('Ready!', 100);
  setTimeout(() => {
    elements.loaderScreen.classList.add('fade-out');
    state.isTrackingActive = true;
    requestAnimationFrame(renderLoop);
  }, 800);
}

// Update the onboarding loader progress
function updateLoader(status, progress) {
  elements.loaderStatus.textContent = status;
  elements.loaderProgress.style.width = `${progress}%`;
}

// Get list of cameras
async function setupCameraList() {
  try {
    // Request permission first to get device labels, then stop temporary stream immediately
    const tempStream = await navigator.mediaDevices.getUserMedia({ video: true });
    tempStream.getTracks().forEach(track => track.stop());
    
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoDevices = devices.filter(device => device.kind === 'videoinput');
    
    elements.cameraSelect.innerHTML = '';
    videoDevices.forEach((device, index) => {
      const option = document.createElement('option');
      option.value = device.deviceId;
      option.textContent = device.label || `Camera ${index + 1}`;
      elements.cameraSelect.appendChild(option);
    });

    if (videoDevices.length > 0) {
      state.currentDeviceId = videoDevices[0].deviceId;
    }
  } catch (err) {
    console.error("Error accessing camera list:", err);
    elements.loaderStatus.textContent = "Camera access denied. Please grant permissions and reload.";
  }
}

// Start webcam stream
// Start webcam stream with timeout fallback
async function startWebcam() {
  if (state.videoStream) {
    state.videoStream.getTracks().forEach(track => track.stop());
  }

  const cameraPromise = new Promise(async (resolve, reject) => {
    const constraints = {
      video: {
        deviceId: state.currentDeviceId ? { exact: state.currentDeviceId } : undefined,
        width: { ideal: 640 },
        height: { ideal: 480 }
      },
      audio: false
    };

    try {
      state.videoStream = await navigator.mediaDevices.getUserMedia(constraints);
      elements.video.srcObject = state.videoStream;
      elements.video.onloadedmetadata = () => {
        elements.video.play();
        state.demoMode = false;
        resizeCanvases();
        resolve(true);
      };
    } catch (err) {
      reject(err);
    }
  });

  // Timeout promise
  const timeoutPromise = new Promise((resolve) => {
    setTimeout(() => {
      resolve(false); // resolve false means timeout, triggering demo fallback
    }, 3500);
  });

  // Race them
  try {
    const cameraSuccess = await Promise.race([cameraPromise, timeoutPromise]);
    if (!cameraSuccess) {
      console.warn("Camera initialization timed out. Falling back to Demo Mode.");
      enableDemoMode();
    }
  } catch (err) {
    console.error("Camera access error:", err);
    enableDemoMode();
  }
}

// Enable Mock demo mode
function enableDemoMode() {
  state.demoMode = true;
  state.isCalibrated = true;
  
  // Hide camera feed and set background
  elements.video.style.display = 'none';
  elements.viewportContainer.style.background = 'radial-gradient(circle at center, #18223c 0%, #070a13 100%)';
  elements.viewportContainer.classList.add('demo-grid');
  
  // Update status UI badges
  const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
  indicator.className = 'status-indicator active';
  elements.trackingStatusBadge.querySelector('.status-text').textContent = 'DEMO';
  elements.promptText.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i> Running in Demo Mode (Camera offline)';
  
  // Hide silhouette overlay
  elements.calibrationOverlay.classList.add('hidden');
  
  resizeCanvases();
}

// Stop webcam stream
function stopWebcam() {
  if (state.videoStream) {
    state.videoStream.getTracks().forEach(track => track.stop());
    state.videoStream = null;
  }
  elements.video.srcObject = null;
  elements.video.style.display = 'none';
  elements.viewportContainer.style.background = 'radial-gradient(circle at center, #18223c 0%, #070a13 100%)';
  elements.viewportContainer.classList.add('demo-grid');
}

// Enter Playground Editor Mode (Interactive Fitting)
function startPlaygroundMode() {
  state.vtoMode = false;
  state.isCalibrated = false;
  state.trackingFound = false;
  state.hoodieGroup.visible = true; // Always visible in editor
  
  // Stop webcam
  stopWebcam();
  
  // Update status UI elements on toolbar
  elements.statusDot.className = 'status-indicator-dot orange';
  elements.statusModeText.textContent = 'PREVIEW MODE';
  elements.btnToggleVTO.innerHTML = '<i class="fa-solid fa-video"></i> <span>Start VTO</span>';
  elements.btnToggleVTO.classList.remove('active');
  elements.editorActionsContainer.style.display = 'flex';
  
  // Hide bottom HUD in Playground editor
  elements.viewportHud.style.display = 'none';
  
  // Hide header badges in Playground editor
  elements.headerBadges.style.display = 'none';
  
  // Update model uploading UI visibility
  updateModelToolbarUI();
  
  // Default Show Body Mesh to true for Editor fitting visual reference
  state.showOccluderDebug = true;
  elements.btnToggleBodyMesh.classList.add('active');
  updateOccluderMaterial();
  
  // Enable grid helpers
  if (state.gridHelper) state.gridHelper.visible = state.showGrid;
  
  // Reset camera view
  state.camera.position.set(0, 0, 4.5);
  state.camera.lookAt(0, 0, 0);
  
  // Initialize OrbitControls so user can rotate view in editor
  if (!state.controls) {
    state.controls = new OrbitControls(state.camera, state.renderer.domElement);
    state.controls.enableDamping = true;
    state.controls.dampingFactor = 0.05;
    state.controls.maxDistance = 10;
    state.controls.minDistance = 2;
  }
  
  // Attach TransformControls if loaded
  if (state.hoodieModel && state.transformControls) {
    state.transformControls.attach(state.hoodieModel);
    setGizmoMode(state.gizmoMode);
  }
  
  // Reset tracking HUD status
  const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
  if (indicator) indicator.className = 'status-indicator active';
  const statusText = elements.trackingStatusBadge.querySelector('.status-text');
  if (statusText) statusText.textContent = 'EDITOR';
  elements.promptText.innerHTML = '<i class="fa-solid fa-compass"></i> Editor Mode: Orbit view or adjust sliders';
  
  // Hide calibration silhouette
  elements.calibrationOverlay.classList.add('hidden');
  
  // Hide debug canvas
  elements.debugCanvas.classList.remove('visible');
}

// Enter Live Try-On Mode (Webcam Tracking)
async function startVTOMode() {
  state.vtoMode = true;
  
  // Disable OrbitControls in VTO tracking
  if (state.controls) {
    state.controls.dispose();
    state.controls = null;
  }
  
  // Detach TransformControls
  if (state.transformControls) {
    state.transformControls.detach();
  }
  
  // Hide grid helpers
  if (state.gridHelper) state.gridHelper.visible = false;
  
  // Reset camera view (matching head-vto z=2.0 configuration)
  state.camera.position.set(0, 0, 2.0);
  state.camera.lookAt(0, 0, 0);
  
  // Initialize OneEuroFilters for smooth tracking (matching head-vto frequency/coefficients)
  const freq = 30; // nominal 30fps webcam feed
  // mincutoff: smaller means smoother stillness (0.35/0.25). beta: larger means faster snap at speed.
  state.trackingFilters.pos = [
    new OneEuroFilter(freq, 0.35, 0.02, 1.0),
    new OneEuroFilter(freq, 0.35, 0.02, 1.0),
    new OneEuroFilter(freq, 0.35, 0.02, 1.0)
  ];
  
  state.trackingFilters.rot = [
    new OneEuroFilter(freq, 0.25, 0.015, 1.0),
    new OneEuroFilter(freq, 0.25, 0.015, 1.0),
    new OneEuroFilter(freq, 0.25, 0.015, 1.0),
    new OneEuroFilter(freq, 0.25, 0.015, 1.0)
  ];
  
  state.trackingFilters.scale = [
    new OneEuroFilter(freq, 0.5, 0.01, 1.0),
    new OneEuroFilter(freq, 0.5, 0.01, 1.0),
    new OneEuroFilter(freq, 0.5, 0.01, 1.0)
  ];
  
  // Hide body mesh wireframe by default in Live VTO
  state.showOccluderDebug = false;
  elements.btnToggleBodyMesh.classList.remove('active');
  updateOccluderMaterial();
  
  // Update status UI elements on toolbar
  elements.statusDot.className = 'status-indicator-dot green';
  elements.statusModeText.textContent = 'VTO MODE ACTIVE';
  elements.btnToggleVTO.innerHTML = '<i class="fa-solid fa-video-slash"></i> <span>Stop VTO</span>';
  elements.btnToggleVTO.classList.add('active');
  
  // Show bottom HUD in Live VTO mode
  elements.viewportHud.style.display = 'flex';
  
  // Show header badges in Live VTO mode
  elements.headerBadges.style.display = 'flex';
  
  // Update model uploading UI visibility
  updateModelToolbarUI();
  
  // Restore camera rendering backdrop
  elements.video.style.display = 'block';
  elements.viewportContainer.classList.remove('demo-grid');
  
  elements.promptText.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Initializing camera and body tracking...';
  
  state.isCalibrated = true;
  
  // Set status indicator to active immediately
  const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
  if (indicator) indicator.className = 'status-indicator active';
  const statusText = elements.trackingStatusBadge.querySelector('.status-text');
  if (statusText) statusText.textContent = 'ACTIVE';
  
  // Keep calibration silhouette hidden
  elements.calibrationOverlay.classList.add('hidden');
  
  // Show skeleton if active
  if (state.showSkeleton) {
    elements.debugCanvas.classList.add('visible');
  }
  
  // Start camera stream
  await startWebcam();
}

// Update the child mesh offsets relative to parent group coordinates
function updateChildTransforms() {
  if (state.hoodieModel) {
    const localCollarOffset = modelBounds.height * 0.30;
    
    // Position local child relative to (0,0,0) in group
    state.hoodieModel.position.set(
      0,
      -localCollarOffset + state.offsets.heightShift,
      state.offsets.depthShift
    );
    if (state.hoodieBaseScale) {
      state.hoodieModel.scale.copy(state.hoodieBaseScale).multiplyScalar(state.offsets.scale);
    } else {
      state.hoodieModel.scale.set(state.offsets.scale, state.offsets.scale, state.offsets.scale);
    }
    // Apply Y-rotation offset of 180 degrees (Math.PI) to make the model face the camera
    state.hoodieModel.rotation.set(state.offsets.pitch, state.offsets.yaw + Math.PI, 0);
  }
  updateOccluderTransforms();
}

// Update the body occluder mesh offsets to stay synchronized with the garment offsets
function updateOccluderTransforms() {
  if (state.occluderModel) {
    const localNeckOffset = occluderBounds.height * 0.28;
    state.occluderModel.position.set(
      0,
      -localNeckOffset + state.offsets.heightShift,
      state.offsets.depthShift
    );
    if (state.occluderBaseScale) {
      state.occluderModel.scale.copy(state.occluderBaseScale).multiplyScalar(state.offsets.scale);
    }
    state.occluderModel.rotation.set(state.offsets.pitch, state.offsets.yaw + Math.PI, 0);
  }
}

// Set gizmo mode (translate, rotate, scale, none)
function setGizmoMode(mode) {
  state.gizmoMode = mode;
  
  elements.btnGizmoTranslate.classList.toggle('active', mode === 'translate');
  elements.btnGizmoRotate.classList.toggle('active', mode === 'rotate');
  elements.btnGizmoScale.classList.toggle('active', mode === 'scale');
  elements.btnGizmoNone.classList.toggle('active', mode === 'none');
  
  if (!state.transformControls) return;
  
  if (mode === 'none') {
    state.transformControls.detach();
  } else {
    if (state.hoodieModel) {
      state.transformControls.attach(state.hoodieModel);
      if (mode === 'translate') state.transformControls.setMode('translate');
      if (mode === 'rotate') state.transformControls.setMode('rotate');
      if (mode === 'scale') state.transformControls.setMode('scale');
    }
  }
}

// Update active model UI elements visibility in toolbar
function updateModelToolbarUI() {
  const hasModel = !!state.loadedAssetName;
  
  if (state.vtoMode) {
    elements.btnUploadGlb.style.display = 'none';
    elements.activeModelInfo.style.display = 'none';
    elements.gizmoSeparator.style.display = 'none';
    elements.btnGizmoTranslate.style.display = 'none';
    elements.btnGizmoRotate.style.display = 'none';
    elements.btnGizmoScale.style.display = 'none';
    elements.btnGizmoNone.style.display = 'none';
    elements.btnResetTransform.style.display = 'none';
    return;
  }
  
  elements.btnUploadGlb.style.display = hasModel ? 'none' : 'flex';
  elements.activeModelInfo.style.display = hasModel ? 'flex' : 'none';
  elements.gizmoSeparator.style.display = hasModel ? 'block' : 'none';
  elements.btnGizmoTranslate.style.display = hasModel ? 'block' : 'none';
  elements.btnGizmoRotate.style.display = hasModel ? 'block' : 'none';
  elements.btnGizmoScale.style.display = hasModel ? 'block' : 'none';
  elements.btnGizmoNone.style.display = hasModel ? 'block' : 'none';
  elements.btnResetTransform.style.display = hasModel ? 'block' : 'none';
  
  if (hasModel) {
    elements.activeModelName.textContent = state.loadedAssetName;
  }
}

// Handle loading and positioning of uploaded custom GLB model
async function handleGlbUpload(file) {
  if (!file) return;
  
  elements.btnUploadGlb.style.display = 'none';
  elements.toolbarLoading.style.display = 'block';
  
  try {
    if (state.hoodieModel) {
      if (state.transformControls) {
        state.transformControls.detach();
      }
      state.hoodieGroup.remove(state.hoodieModel);
      state.hoodieModel = null;
    }
    
    const fileUrl = URL.createObjectURL(file);
    const loader = new GLTFLoader();
    
    const gltf = await new Promise((resolve, reject) => {
      loader.load(fileUrl, resolve, undefined, reject);
    });
    
    // Center the geometry so the local origin is at the bounding box center
    const tempBox = new THREE.Box3().setFromObject(gltf.scene);
    const tempCenter = tempBox.getCenter(new THREE.Vector3());
    gltf.scene.children.forEach((child) => {
      child.position.sub(tempCenter);
    });
    
    state.hoodieModel = gltf.scene;
    
    const box = new THREE.Box3().setFromObject(state.hoodieModel);
    const size = box.getSize(new THREE.Vector3());
    
    modelBounds.width = size.x;
    modelBounds.height = size.y;
    modelBounds.depth = size.z;
    modelBounds.center.set(0, 0, 0);
    
    const localCollarOffset = modelBounds.height * 0.30;
    
    // Load saved transforms if present
    const saved = localStorage.getItem(`vto_transform_${file.name}`);
    if (saved) {
      try {
        const data = JSON.parse(saved);
        state.offsets.scale = data.scaling.x;
        state.offsets.heightShift = data.position.y - (-localCollarOffset);
        state.offsets.depthShift = data.position.z;
        state.offsets.pitch = data.rotation.x;
        state.offsets.yaw = data.rotation.y;
        
        state.hoodieModel.position.set(data.position.x, data.position.y, data.position.z);
        state.hoodieModel.scale.set(data.scaling.x, data.scaling.y, data.scaling.z);
        state.hoodieModel.rotation.set(data.rotation.x, data.rotation.y, data.rotation.z);
      } catch (e) {
        console.error("Error restoring saved transform:", e);
      }
    } else {
      state.offsets.scale = 1.0;
      state.offsets.heightShift = 0.0;
      state.offsets.depthShift = -0.05;
      state.offsets.pitch = 0.0;
      state.offsets.yaw = 0.0;
      
      state.hoodieModel.position.set(
        0,
        -localCollarOffset,
        -0.05
      );
    }
    
    state.hoodieModel.traverse((child) => {
      if (child.isMesh) {
        child.castShadow = true;
        child.receiveShadow = true;
        if (!child.material) {
          child.material = new THREE.MeshStandardMaterial({
            color: 0xff2e93,
            roughness: 0.5,
            metalness: 0.1,
            side: THREE.DoubleSide
          });
        } else {
          child.material.side = THREE.DoubleSide;
        }
      }
    });
    
    state.hoodieGroup.add(state.hoodieModel);
    state.loadedAssetName = file.name;
    setGizmoMode('translate');
    
    console.log(`Custom GLB model loaded: ${file.name}`);
  } catch (err) {
    console.error("Error loading uploaded GLB:", err);
    alert("Failed to load GLB file. Make sure it is a valid glTF 2.0 binary file.");
  } finally {
    elements.toolbarLoading.style.display = 'none';
    updateModelToolbarUI();
    updateChildTransforms();
  }
}

// Clear current active garment model
function clearActiveModel() {
  if (state.transformControls) {
    state.transformControls.detach();
  }
  if (state.hoodieModel) {
    state.hoodieGroup.remove(state.hoodieModel);
    state.hoodieModel = null;
  }
  state.loadedAssetName = '';
  updateModelToolbarUI();
}

// Reset garment transforms back to baseline defaults
function resetGarmentTransform() {
  if (!state.hoodieModel) return;
  
  state.offsets.scale = 1.0;
  state.offsets.heightShift = 0.0;
  state.offsets.depthShift = -0.05;
  state.offsets.pitch = 0.0;
  state.offsets.yaw = 0.0;
  
  const localCollarOffset = modelBounds.height * 0.30;
  state.hoodieModel.position.set(
    0,
    -localCollarOffset + state.offsets.heightShift,
    state.offsets.depthShift
  );
  if (state.hoodieBaseScale) {
    state.hoodieModel.scale.copy(state.hoodieBaseScale);
  } else {
    state.hoodieModel.scale.set(1, 1, 1);
  }
  // Reset Y-rotation facing the front (Math.PI)
  state.hoodieModel.rotation.set(0, Math.PI, 0);
  
  if (state.occluderModel) {
    const localNeckOffset = occluderBounds.height * 0.28;
    state.occluderModel.position.set(0, -localNeckOffset, -0.05);
    if (state.occluderBaseScale) {
      state.occluderModel.scale.copy(state.occluderBaseScale);
    }
    state.occluderModel.rotation.set(0, Math.PI, 0);
  }
  
  if (state.loadedAssetName) {
    localStorage.removeItem(`vto_transform_${state.loadedAssetName}`);
  }
  
  if (state.transformControls) {
    state.transformControls.detach();
    state.transformControls.attach(state.hoodieModel);
  }
}

// Save current transformation coordinates to LocalStorage
function saveTransformToLocalStorage() {
  if (!state.loadedAssetName || !state.hoodieModel) return;
  
  const transformData = {
    position: {
      x: state.hoodieModel.position.x,
      y: state.hoodieModel.position.y,
      z: state.hoodieModel.position.z
    },
    scaling: {
      x: state.hoodieModel.scale.x,
      y: state.hoodieModel.scale.y,
      z: state.hoodieModel.scale.z
    },
    rotation: {
      x: state.hoodieModel.rotation.x,
      y: state.hoodieModel.rotation.y,
      z: state.hoodieModel.rotation.z
    }
  };
  
  localStorage.setItem(`vto_transform_${state.loadedAssetName}`, JSON.stringify(transformData));
  console.log(`Saved transform preset for: ${state.loadedAssetName}`);
}

// Initialize MediaPipe Pose Landmarker
async function initMediaPipe() {
  try {
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    state.poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
        delegate: "GPU"
      },
      runningMode: "VIDEO",
      outputSegmentationMasks: false
    });
  } catch (err) {
    console.error("Error initializing MediaPipe PoseLandmarker:", err);
    alert("Failed to load body tracking model. Using offline backup is recommended.");
  }
}

// Initialize Three.js scene
function initThreeJS() {
  const container = elements.viewportContainer;
  const width = container.clientWidth;
  const height = container.clientHeight;
  
  // Scene
  state.scene = new THREE.Scene();
  
  // Camera - Perspective Camera matching viewport aspect ratio (60 deg FOV matching webcam standards)
  state.camera = new THREE.PerspectiveCamera(60, width / height, 0.1, 100);
  state.camera.position.set(0, 0, 4.5); // Position 4.5 units back
  
  // WebGL Renderer - preserveDrawingBuffer enabled for snapshots
  state.renderer = new THREE.WebGLRenderer({
    canvas: elements.threeCanvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true
  });
  state.renderer.setSize(width, height);
  state.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  state.renderer.shadowMap.enabled = true;
  state.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Ambient Light (Overall soft illumination)
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  state.scene.add(ambientLight);
  
  // Key Light (Directional, casts shadows)
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
  keyLight.position.set(3, 5, 4);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 1024;
  keyLight.shadow.mapSize.height = 1024;
  keyLight.shadow.bias = -0.001;
  state.scene.add(keyLight);
  
  // Fill Light (Soft light from opposite side)
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.6);
  fillLight.position.set(-3, 2, 2);
  state.scene.add(fillLight);
  
  // Back Rim Light (Separates model from background)
  const rimLight = new THREE.DirectionalLight(0xffffff, 0.9);
  rimLight.position.set(0, 3, -4);
  state.scene.add(rimLight);
  
  // Point Light at collar chest for beautiful specular highlights
  const chestLight = new THREE.PointLight(0xffffff, 1.5, 5);
  chestLight.position.set(0, 0, 1.5);
  state.scene.add(chestLight);

  // Group to contain hoodie and apply offsets/interpolations
  state.hoodieGroup = new THREE.Group();
  state.hoodieGroup.visible = false; // Hide until user is tracked
  state.scene.add(state.hoodieGroup);

  // Create Grid helper
  state.gridHelper = new THREE.GridHelper(10, 10, 0x00f2fe, 0x1f2937);
  state.gridHelper.position.y = -1.2;
  state.scene.add(state.gridHelper);
  
  // TransformControls for visual fitting
  state.transformControls = new TransformControls(state.camera, state.renderer.domElement);
  state.transformControls.size = 0.75;
  state.transformControls.addEventListener('dragging-changed', (event) => {
    if (state.controls) {
      state.controls.enabled = !event.value;
    }
  });
  
  // Update offsets when dragging handles
  state.transformControls.addEventListener('change', () => {
    if (!state.vtoMode && state.hoodieModel && state.transformControls.object) {
      const localCollarOffset = modelBounds.height * 0.30;
      
      state.offsets.heightShift = state.hoodieModel.position.y - (-localCollarOffset);
      state.offsets.depthShift = state.hoodieModel.position.z;
      state.offsets.scale = state.hoodieModel.scale.x / (state.hoodieBaseScale ? state.hoodieBaseScale.x : 1.0);
      state.offsets.pitch = state.hoodieModel.rotation.x;
      state.offsets.yaw = state.hoodieModel.rotation.y;
    }
  });
  
  state.scene.add(state.transformControls);
}

// Load the 3D GLB Hoodie model
function loadHoodieModel() {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    const glbUrl = "/HUDIJS PA DETALJAM.glb";
    
    loader.load(
      glbUrl,
      (gltf) => {
        // Center the geometry so the local origin is at the bounding box center
        const tempBox = new THREE.Box3().setFromObject(gltf.scene);
        const tempCenter = tempBox.getCenter(new THREE.Vector3());
        gltf.scene.children.forEach((child) => {
          child.position.sub(tempCenter);
        });
        
        state.hoodieModel = gltf.scene;
        
        // Compute bounding box of centered model (which includes the loaded raw scale)
        const box = new THREE.Box3().setFromObject(state.hoodieModel);
        const rawWidth = box.max.x - box.min.x;
        
        // Normalize the hoodie scale to physical meters (e.g. baseline sleeve-to-sleeve width = 0.85 meters)
        const targetPhysicalWidth = 0.85;
        const normalizationScale = targetPhysicalWidth / rawWidth;
        state.hoodieModel.scale.multiplyScalar(normalizationScale);
        
        // Store normalized base scale so we can apply offsets relative to it
        state.hoodieBaseScale = state.hoodieModel.scale.clone();
        
        // Compute bounding box of normalized model
        const normalizedBox = new THREE.Box3().setFromObject(state.hoodieModel);
        modelBounds.width = normalizedBox.max.x - normalizedBox.min.x;
        modelBounds.height = normalizedBox.max.y - normalizedBox.min.y;
        modelBounds.depth = normalizedBox.max.z - normalizedBox.min.z;
        normalizedBox.getCenter(modelBounds.center); // (should be 0,0,0)
        
        const localCollarOffset = modelBounds.height * 0.30;
        
        // Check for saved transforms
        state.loadedAssetName = "HUDIJS PA DETALJAM.glb";
        const saved = localStorage.getItem(`vto_transform_${state.loadedAssetName}`);
        if (saved) {
          try {
            const data = JSON.parse(saved);
            state.offsets.scale = data.scaling.x / (state.hoodieBaseScale ? state.hoodieBaseScale.x : 1.0);
            state.offsets.heightShift = data.position.y - (-localCollarOffset);
            state.offsets.depthShift = data.position.z;
            state.offsets.pitch = data.rotation.x;
            state.offsets.yaw = data.rotation.y;
            
            state.hoodieModel.position.set(data.position.x, data.position.y, data.position.z);
            state.hoodieModel.scale.set(data.scaling.x, data.scaling.y, data.scaling.z);
            state.hoodieModel.rotation.set(data.rotation.x, data.rotation.y, data.rotation.z);
          } catch (e) {
            console.error("Error restoring saved transform:", e);
          }
        } else {
          // Set defaults
          state.offsets.scale = 1.0;
          state.offsets.heightShift = 0.0;
          state.offsets.depthShift = -0.05;
          state.offsets.pitch = 0.0;
          state.offsets.yaw = 0.0;
          
          state.hoodieModel.position.set(
            0,
            -localCollarOffset + state.offsets.heightShift,
            state.offsets.depthShift
          );
          state.hoodieModel.scale.copy(state.hoodieBaseScale);
          // Face the front by default (Math.PI)
          state.hoodieModel.rotation.set(state.offsets.pitch, state.offsets.yaw + Math.PI, 0);
        }
        
        // Add model to container group
        state.hoodieGroup.add(state.hoodieModel);
        
        // Set initial materials
        updateHoodieMaterials();
        
        // Attach gizmo if in Editor
        if (!state.vtoMode && state.transformControls) {
          state.transformControls.attach(state.hoodieModel);
        }
        
        console.log("Hoodie model loaded successfully (centered). Dimensions:", modelBounds);
        resolve();
      },
      (xhr) => {
        if (xhr.total) {
          const percent = Math.round((xhr.loaded / xhr.total) * 100);
          updateLoader(`Loading 3D garment model... ${percent}%`, 70 + (percent * 0.2));
        }
      },
      (err) => {
        console.error("Error loading GLB hoodie:", err);
        // Fallback: create a basic 3D shape if file missing
        createFallbackHoodie();
        resolve();
      }
    );
  });
}

// Create a fallback mesh if GLB fails to load
function createFallbackHoodie() {
  console.warn("Creating fallback 3D representation...");
  const geometry = new THREE.ConeGeometry(0.7, 1.5, 4);
  const material = new THREE.MeshStandardMaterial({ color: 0xff2e93, roughness: 0.5 });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.y = Math.PI / 4;
  state.hoodieModel = mesh;
  state.hoodieGroup.add(mesh);
  
  // Attach gizmo if in Editor
  if (!state.vtoMode && state.transformControls) {
    state.transformControls.attach(state.hoodieModel);
  }
  
  modelBounds.width = 1.4;
  modelBounds.height = 1.5;
  modelBounds.depth = 1.4;
  modelBounds.center.set(0, 0, 0);
}

// Load the 3D GLB Body Blockout model as an invisible occluder
function loadOccluderModel() {
  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    const glbUrl = "/body_blockout_sculpt_base.glb";
    
    loader.load(
      glbUrl,
      (gltf) => {
        // Center the geometry of the body occluder so its local origin is at its center
        const tempBox = new THREE.Box3().setFromObject(gltf.scene);
        const tempCenter = tempBox.getCenter(new THREE.Vector3());
        gltf.scene.children.forEach((child) => {
          child.position.sub(tempCenter);
        });
        
        state.occluderModel = gltf.scene;
        
        // Compute bounding box once
        const box = new THREE.Box3().setFromObject(state.occluderModel);
        const size = box.getSize(new THREE.Vector3());
        
        occluderBounds.width = size.x;
        occluderBounds.height = size.y;
        occluderBounds.depth = size.z;
        occluderBounds.center.set(0, 0, 0);
        
        // Align occluder geometry so the neck collar aligns with (0,0,0) in group space
        const localNeckOffset = occluderBounds.height * 0.28;
        state.occluderModel.position.set(
          0,
          -localNeckOffset,
          -0.05
        );
        
        // Scale body model relative to normalized hoodie (both are in meters)
        const bodyFitScale = (modelBounds.width * 0.88) / occluderBounds.width;
        state.occluderModel.scale.multiplyScalar(bodyFitScale);
        
        // Face the front (Y rotated 180 degrees / Math.PI)
        state.occluderModel.rotation.set(0, Math.PI, 0);
        
        // Store base scale
        state.occluderBaseScale = state.occluderModel.scale.clone();
        
        // Apply current offsets (in case a transform was restored by loadHoodieModel)
        state.occluderModel.position.set(
          0,
          -localNeckOffset + state.offsets.heightShift,
          state.offsets.depthShift
        );
        state.occluderModel.scale.copy(state.occluderBaseScale).multiplyScalar(state.offsets.scale);
        state.occluderModel.rotation.set(state.offsets.pitch, state.offsets.yaw + Math.PI, 0);
        
        // Apply material settings
        updateOccluderMaterial();
        
        // Add body occluder to the same tracking group as the hoodie
        state.hoodieGroup.add(state.occluderModel);
        
        console.log("Body occluder model loaded and synchronized. Scale factor:", bodyFitScale);
        resolve();
      },
      undefined,
      (err) => {
        console.error("Error loading body occluder GLB:", err);
        resolve(); // resolve anyway to avoid blocking load
      }
    );
  });
}

// Update occluder body material based on toggles and active mode
function updateOccluderMaterial() {
  if (!state.occluderModel) return;
  
  let material;
  
  if (!state.vtoMode) {
    // Playground Editor Mode
    if (!state.showOccluderDebug) {
      // Hide body mesh
      material = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        colorWrite: false
      });
    } else {
      // Clay Sculpt mode (White/gray plaster)
      material = new THREE.MeshStandardMaterial({
        color: 0xa0a0b0,
        roughness: 0.65,
        metalness: 0.05,
        side: THREE.DoubleSide
      });
    }
  } else {
    // Live Try-On Mode
    if (!state.enableOcclusion) {
      // Disabled completely
      material = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
        colorWrite: false
      });
    } else if (state.showOccluderDebug) {
      // Wireframe overlay debug
      material = new THREE.MeshBasicMaterial({
        color: 0x00f2fe,
        wireframe: true,
        transparent: true,
        opacity: 0.18,
        side: THREE.DoubleSide
      });
    } else {
      // Invisible occluder (depth buffer only)
      material = new THREE.MeshBasicMaterial({
        colorWrite: false,
        depthWrite: true,
        side: THREE.DoubleSide
      });
    }
  }
  
  state.occluderModel.traverse((child) => {
    if (child.isMesh) {
      child.material = material;
      // Force occluder to render BEFORE the garment mesh in VTO mode
      if (state.vtoMode && state.enableOcclusion) {
        child.renderOrder = -1;
      } else {
        child.renderOrder = 0;
      }
    }
  });
}

// Resize canvases to match container size and aspect ratio
function resizeCanvases() {
  const container = elements.viewportContainer;
  const width = container.clientWidth;
  const height = container.clientHeight;
  
  // Resize ThreeJS renderer and update camera aspect ratio
  if (state.camera && state.renderer) {
    state.camera.aspect = width / height;
    state.camera.updateProjectionMatrix();
    state.renderer.setSize(width, height);
  }
  
  // Resize 2D Debug Skeleton canvas
  elements.debugCanvas.width = width;
  elements.debugCanvas.height = height;
}

// ==========================================================================
// MATERIAL GENERATION & APPLICATION
// ==========================================================================

function updateHoodieMaterials() {
  if (!state.hoodieModel) return;

  const colorHex = parseInt(state.activeColor.replace('#', '0x'));
  let mainMaterial;

  switch (state.activeStyle) {
    case 'glass':
      mainMaterial = new THREE.MeshPhysicalMaterial({
        color: colorHex,
        transparent: true,
        opacity: Math.min(state.opacity, 0.45),
        roughness: 0.15,
        metalness: 0.1,
        transmission: 0.9,      // Glass refraction
        thickness: 1.5,         // Material volume depth
        ior: 1.5,
        clearcoat: 1.0,
        clearcoatRoughness: 0.1,
        side: THREE.DoubleSide
      });
      break;

    case 'hologram':
      mainMaterial = new THREE.MeshStandardMaterial({
        color: colorHex,
        transparent: true,
        opacity: Math.min(state.opacity, 0.65),
        emissive: colorHex,
        emissiveIntensity: 1.5,
        roughness: 0.2,
        metalness: 0.2,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide
      });
      break;

    case 'wireframe':
      mainMaterial = new THREE.MeshBasicMaterial({
        color: colorHex,
        wireframe: true,
        transparent: true,
        opacity: Math.min(state.opacity, 0.85)
      });
      break;

    case 'fabric':
    default:
      mainMaterial = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.72,       // Soft fabric look
        metalness: 0.08,
        transparent: state.opacity < 0.98,
        opacity: state.opacity,
        side: THREE.DoubleSide
      });
  }

  // Accent materials for details to make it look premium
  const metalMaterial = new THREE.MeshStandardMaterial({
    color: 0xdddddd,
    metalness: 0.9,
    roughness: 0.1,
    side: THREE.DoubleSide
  });

  const stringMaterial = new THREE.MeshStandardMaterial({
    color: 0x222222,
    roughness: 0.85,
    metalness: 0.05,
    side: THREE.DoubleSide
  });

  // Apply materials to hoodie sub-meshes
  state.hoodieModel.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      
      const meshName = child.name.toLowerCase();
      
      // Match mesh names
      if (meshName.includes('holes') || meshName.includes('gali') || meshName.includes('eyelet')) {
        // Metallic eyelets and lace ends
        child.material = metalMaterial;
      } else if (meshName.includes('striki') || meshName.includes('string') || meshName.includes('lace')) {
        // Dark fabric strings
        child.material = stringMaterial;
      } else {
        // Primary hoodie fabric body
        child.material = mainMaterial;
      }
    }
  });
}

// ==========================================================================
// TRACKING AND COORDINATE MAPPING
// ==========================================================================

// Calculate visible coordinate mapped to the cropped cover-style webcam viewport
function getVisibleCoordinate(landmark, containerWidth, containerHeight, videoWidth, videoHeight) {
  const containerAspect = containerWidth / containerHeight;
  const videoAspect = videoWidth / videoHeight;
  
  let xVisible = landmark.x;
  let yVisible = landmark.y;
  
  if (containerAspect > videoAspect) {
    // Container is wider than video (cropped top/bottom)
    const visibleRangeY = videoAspect / containerAspect;
    const yMin = 0.5 - visibleRangeY / 2;
    yVisible = (landmark.y - yMin) / visibleRangeY;
  } else {
    // Container is taller than video (cropped left/right)
    const visibleRangeX = containerAspect / videoAspect;
    const xMin = 0.5 - visibleRangeX / 2;
    xVisible = (landmark.x - xMin) / visibleRangeX;
  }
  
  return { x: xVisible, y: yVisible };
}

// Map 2D normalized camera coordinates to 3D Three.js space matching perspective frustum at targetZ
function get3DCoordinate(landmarkVisible, camera, aspect, targetZ) {
  const fovRad = (camera.fov * Math.PI) / 180;
  
  // Calculate frustum width/height at this depth
  const distance = camera.position.z - targetZ;
  const visibleHeight = 2 * Math.tan(fovRad / 2) * distance;
  const visibleWidth = visibleHeight * aspect;
  
  // Map coordinates (mirrored horizontally)
  // X: 0 is camera left (user right) -> should map to positive X (screen right)
  // Y: 0 is camera top -> should map to positive Y (screen top)
  const x = (0.5 - landmarkVisible.x) * visibleWidth;
  const y = (0.5 - landmarkVisible.y) * visibleHeight;
  
  return new THREE.Vector3(x, y, targetZ);
}

// Core processing step: read landmarks, compute fit transformations, draw skeleton
function processPoseTracking(landmarks) {
  const container = elements.viewportContainer;
  const aspect = container.clientWidth / container.clientHeight;
  const containerWidth = container.clientWidth;
  const containerHeight = container.clientHeight;
  
  // Get raw video dimensions, fallback to 640x480 if not loaded
  const videoWidth = elements.video.videoWidth || 640;
  const videoHeight = elements.video.videoHeight || 480;
  
  // Required fitting landmarks: Left Shoulder (11), Right Shoulder (12), Left Hip (23), Right Hip (24)
  const lmLeftShoulder = landmarks[11];
  const lmRightShoulder = landmarks[12];
  const lmLeftHip = landmarks[23];
  const lmRightHip = landmarks[24];
  
  // Check tracking confidence. If too low, mark tracking as lost.
  if (lmLeftShoulder.visibility < 0.55 || lmRightShoulder.visibility < 0.55) {
    state.trackingFound = false;
    return;
  }
  state.trackingFound = true;
  
  // Update status when tracking is active
  elements.promptText.textContent = "Body tracking active.";
  const trackingIndicator = elements.trackingStatusBadge.querySelector('.status-indicator');
  if (trackingIndicator) trackingIndicator.className = 'status-indicator active';
  const trackingStatusText = elements.trackingStatusBadge.querySelector('.status-text');
  if (trackingStatusText) trackingStatusText.textContent = 'ACTIVE';
  
  // Map raw normalized landmarks to visible cropped screen coordinates
  const visibleLS = getVisibleCoordinate(lmLeftShoulder, containerWidth, containerHeight, videoWidth, videoHeight);
  const visibleRS = getVisibleCoordinate(lmRightShoulder, containerWidth, containerHeight, videoWidth, videoHeight);
  
  // Calculate screen-space shoulder width fraction from visible coordinates
  const screenShoulderWidth = Math.abs(visibleLS.x - visibleRS.x);
  
  // Clamp screen shoulder width to a safe range (0.32 to 0.70) to prevent size blowups when shoulders are cropped
  const safeShoulderWidth = Math.max(0.32, Math.min(0.70, screenShoulderWidth));
  
  // Calculate dynamic depth distance D from camera based on field of view and aspect
  const fovRad = (state.camera.fov * Math.PI) / 180;
  const visibleWidthFactor = 2 * Math.tan(fovRad / 2) * aspect;
  
  // Reference physical shoulder-to-shoulder width (average adult: 0.41 meters)
  const physicalShoulderWidth = 0.41;
  
  let D = physicalShoulderWidth / (safeShoulderWidth * visibleWidthFactor);
  D = Math.max(0.3, Math.min(4.5, D));
  
  // targetZ position along negative Z axis from camera
  const targetZ = state.camera.position.z - D;
  
  // Convert landmarks to 3D coordinates in ThreeJS at calculated depth Z using visible coordinates
  const pLeftShoulder = get3DCoordinate(visibleLS, state.camera, aspect, targetZ);
  const pRightShoulder = get3DCoordinate(visibleRS, state.camera, aspect, targetZ);
  
  const visibleLH = getVisibleCoordinate(lmLeftHip, containerWidth, containerHeight, videoWidth, videoHeight);
  const visibleRH = getVisibleCoordinate(lmRightHip, containerWidth, containerHeight, videoWidth, videoHeight);
  const pLeftHip = get3DCoordinate(visibleLH, state.camera, aspect, targetZ);
  const pRightHip = get3DCoordinate(visibleRH, state.camera, aspect, targetZ);
  
  // 1. POSITIONING
  // Torso center is the midpoint between left and right shoulders
  const shoulderMidpoint = new THREE.Vector3().addVectors(pLeftShoulder, pRightShoulder).multiplyScalar(0.5);
  state.targetPosition.copy(shoulderMidpoint);
  
  // 2. SCALING (Handled naturally by Z-depth perspective projection; scale stays at 1.0)
  state.targetScale.set(1.0, 1.0, 1.0);
  
  // 3. ROTATION (Yaw, Pitch, Roll)
  const dX = pRightShoulder.x - pLeftShoulder.x;
  const dY = pRightShoulder.y - pLeftShoulder.y;
  const dZ = pRightShoulder.z - pLeftShoulder.z;
  
  // Roll: Tilt in XY plane (tilting head side-to-side)
  const roll = Math.atan2(dY, dX);
  
  // Yaw: Turn in XZ plane (turning body left-to-right)
  // Mirror correction: invert turn direction so the hoodie rotates with the user
  const yaw = -Math.atan2(dZ, dX);
  
  // Pitch is 0 (vertical gravity draping)
  const pitch = 0;
  
  // Set quaternion rotation
  const euler = new THREE.Euler(pitch, yaw, roll, 'YXZ');
  state.targetQuaternion.setFromEuler(euler);
  
  // Handle Calibration Overlay visibility (completely bypassed for direct tryon)
}

// Silhouette Calibration Verification
function checkCalibration(lShoulder, rShoulder, lHip, rHip) {
  // Verify user is roughly in the center of the frame and matches the silhouette size.
  // Shoulder width in ThreeJS units should be in a reasonable range (e.g. 0.6 - 1.2)
  const sWidth = lShoulder.distanceTo(rShoulder);
  const isCentered = Math.abs((lShoulder.x + rShoulder.x) / 2) < 0.5;
  const isCorrectDistance = sWidth > 0.55 && sWidth < 1.3;
  
  if (isCentered && isCorrectDistance) {
    state.isCalibrated = true;
    elements.calibrationOverlay.classList.add('hidden');
    elements.promptText.textContent = "Body tracking active. Style adjusted.";
    
    // Animate badge
    const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
    indicator.className = 'status-indicator active';
    elements.trackingStatusBadge.querySelector('.status-text').textContent = 'ACTIVE';
  } else {
    // Calibrating status
    const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
    indicator.className = 'status-indicator calibrating';
    elements.trackingStatusBadge.querySelector('.status-text').textContent = 'CALIBRATING';
    elements.promptText.textContent = "Move backwards or forwards to fit the calibration template";
  }
}

// Draw MediaPipe skeleton in PIP Canvas for debug visibility
function drawSkeletonDebug(landmarks) {
  if (!state.showSkeleton) return;
  
  const ctx = elements.debugCtx;
  const canvas = elements.debugCanvas;
  
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  
  // Set canvas size (keep mirrored or draw mirrored?)
  // Let's draw it mirrored so it matches the mirrored webcam.
  ctx.save();
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  
  // Drawing parameters
  ctx.strokeStyle = '#00f2fe';
  ctx.lineWidth = 2.5;
  ctx.fillStyle = '#ff2e93';
  
  const width = canvas.width;
  const height = canvas.height;
  
  // Get raw video dimensions, fallback to 640x480 if not loaded
  const videoWidth = elements.video.videoWidth || 640;
  const videoHeight = elements.video.videoHeight || 480;
  
  // Convert Pose landmarks coordinates
  const getXY = (lm) => {
    const visible = getVisibleCoordinate(lm, width, height, videoWidth, videoHeight);
    return {
      x: visible.x * width,
      y: visible.y * height
    };
  };
  
  // Main connection paths (shoulders, torso, arms)
  const connections = [
    [11, 12], // shoulders
    [11, 23], // left side torso
    [12, 24], // right side torso
    [23, 24], // hips
    [11, 13], [13, 15], // left arm
    [12, 14], [14, 16]  // right arm
  ];
  
  // Draw connections
  connections.forEach(([i1, i2]) => {
    const pt1 = getXY(landmarks[i1]);
    const pt2 = getXY(landmarks[i2]);
    
    if (landmarks[i1].visibility > 0.5 && landmarks[i2].visibility > 0.5) {
      ctx.beginPath();
      ctx.moveTo(pt1.x, pt1.y);
      ctx.lineTo(pt2.x, pt2.y);
      ctx.stroke();
    }
  });
  
  // Draw landmark points
  const pointsToDraw = [11, 12, 13, 14, 15, 16, 23, 24];
  pointsToDraw.forEach(idx => {
    const lm = landmarks[idx];
    if (lm.visibility > 0.5) {
      const pt = getXY(lm);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4, 0, 2 * Math.PI);
      ctx.fill();
    }
  });
  
  ctx.restore();
}

// Generate mock keypoints for demonstration when webcam is offline
function getMockLandmarks() {
  const time = performance.now() * 0.001;
  const swayX = Math.sin(time * 0.8) * 0.03;
  const swayY = Math.cos(time * 1.2) * 0.015;
  const breath = 1.0 + Math.sin(time * 1.8) * 0.01;

  return {
    11: { x: (0.57 + swayX) * breath, y: 0.38 + swayY, z: -0.04 + Math.sin(time) * 0.03, visibility: 0.9 }, // Left Shoulder
    12: { x: (0.43 + swayX) * breath, y: 0.38 + swayY, z: -0.04 - Math.sin(time) * 0.03, visibility: 0.9 }, // Right Shoulder
    23: { x: 0.55 + swayX, y: 0.70 + swayY * 0.5, z: -0.01, visibility: 0.9 }, // Left Hip
    24: { x: 0.45 + swayX, y: 0.70 + swayY * 0.5, z: -0.01, visibility: 0.9 }  // Right Hip
  };
}

// ==========================================================================
// RENDER LOOP & SMOOTH INTERPOLATION
// ==========================================================================

function renderLoop() {
  if (!state.isTrackingActive) return;
  
  // Calculate FPS (smoothed over 30 frames to prevent DOM layout flickering)
  const now = performance.now();
  const delta = now - state.lastFrameTime;
  state.lastFrameTime = now;
  
  if (state.frameCount === undefined) {
    state.frameCount = 0;
    state.fpsSum = 0;
  }
  
  state.frameCount++;
  state.fpsSum += Math.round(1000 / delta);
  
  if (state.frameCount >= 30) {
    state.fps = Math.round(state.fpsSum / state.frameCount);
    elements.fpsCounter.textContent = String(state.fps).padStart(2, '0');
    state.frameCount = 0;
    state.fpsSum = 0;
  }
  
  if (!state.vtoMode) {
    // ----------------------------------------------------------------------
    // PLAYGROUND / EDITOR MODE
    // ----------------------------------------------------------------------
    if (state.controls) {
      state.controls.update();
    }
    
    // Set stationary visual coordinates for Editor
    state.hoodieGroup.visible = true;
    state.hoodieGroup.position.set(0, -0.5, 0);
    state.hoodieGroup.scale.set(1.0, 1.0, 1.0);
    state.hoodieGroup.rotation.set(0, 0, 0);
    
  } else {
    // ----------------------------------------------------------------------
    // LIVE VTO MODE
    // ----------------------------------------------------------------------
    // Run Pose Landmarker tracking or Demo Mock tracking
    if (state.demoMode) {
      const mockLandmarks = getMockLandmarks();
      processPoseTracking(mockLandmarks);
      drawSkeletonDebug(mockLandmarks);
    } else if (state.poseLandmarker && elements.video.readyState >= 2) {
      const results = state.poseLandmarker.detectForVideo(elements.video, now);
      
      if (results.landmarks && results.landmarks.length > 0) {
        const landmarks = results.landmarks[0];
        processPoseTracking(landmarks);
        drawSkeletonDebug(landmarks);
      } else {
        state.trackingFound = false;
      }
    }

    // Smoothly interpolate (Lerp) 3D Model transformation targets to avoid tracking noise jitters
    if (state.trackingFound) {
      state.hoodieGroup.visible = true;
      
      const timeSec = now / 1000.0;
      
      if (state.trackingFilters.pos[0]) {
        // Use adaptive OneEuroFilters for smooth tracking without lag
        const fx = state.trackingFilters.pos[0].filter(state.targetPosition.x, timeSec);
        const fy = state.trackingFilters.pos[1].filter(state.targetPosition.y, timeSec);
        const fz = state.trackingFilters.pos[2].filter(state.targetPosition.z, timeSec);
        state.hoodieGroup.position.set(fx, fy, fz);
        
        const sx = state.trackingFilters.scale[0].filter(state.targetScale.x, timeSec);
        const sy = state.trackingFilters.scale[1].filter(state.targetScale.y, timeSec);
        const sz = state.trackingFilters.scale[2].filter(state.targetScale.z, timeSec);
        state.hoodieGroup.scale.set(sx, sy, sz);
        
        const rx = state.trackingFilters.rot[0].filter(state.targetQuaternion.x, timeSec);
        const ry = state.trackingFilters.rot[1].filter(state.targetQuaternion.y, timeSec);
        const rz = state.trackingFilters.rot[2].filter(state.targetQuaternion.z, timeSec);
        const rw = state.trackingFilters.rot[3].filter(state.targetQuaternion.w, timeSec);
        state.hoodieGroup.quaternion.set(rx, ry, rz, rw).normalize();
      } else {
        // Fallback: standard Lerp/Slerp
        state.hoodieGroup.position.lerp(state.targetPosition, LERP_FACTOR);
        state.hoodieGroup.scale.lerp(state.targetScale, LERP_FACTOR);
        state.hoodieGroup.quaternion.slerp(state.targetQuaternion, SLERP_FACTOR);
      }
    } else {
      // If tracking is lost, slowly fade/scale down the hoodie
      state.hoodieGroup.scale.lerp(new THREE.Vector3(0, 0, 0), 0.1);
      if (state.hoodieGroup.scale.x < 0.05) {
        state.hoodieGroup.visible = false;
      }
      
      // Reset status badge
      if (state.isCalibrated) {
        elements.promptText.textContent = "Tracking lost. Reposition yourself.";
        const indicator = elements.trackingStatusBadge.querySelector('.status-indicator');
        indicator.className = 'status-indicator inactive';
        elements.trackingStatusBadge.querySelector('.status-text').textContent = 'OFFLINE';
      }
    }
  }
  
  // Render Three.js scene
  state.renderer.render(state.scene, state.camera);
  
  requestAnimationFrame(renderLoop);
}

// ==========================================================================
// EVENT HANDLERS & CONTROL BINDING
// ==========================================================================

function bindEvents() {
  // Mirror toggle
  elements.btnMirror.addEventListener('click', () => {
    state.mirrored = !state.mirrored;
    elements.video.style.transform = state.mirrored ? 'scaleX(-1)' : 'scaleX(1)';
    elements.btnMirror.classList.toggle('active', state.mirrored);
  });
  
  // Debug skeleton toggle
  elements.btnDebug.addEventListener('click', () => {
    state.showSkeleton = !state.showSkeleton;
    elements.btnDebug.classList.toggle('active', state.showSkeleton);
    elements.debugCanvas.classList.toggle('visible', state.showSkeleton);
  });

  // Switch camera source
  elements.cameraSelect.addEventListener('change', (e) => {
    state.currentDeviceId = e.target.value;
    startWebcam();
  });
  
  // Shutter Snapshot trigger
  elements.btnShutter.addEventListener('click', captureSnapshot);
  
  // Lightbox Close
  elements.btnCloseLightbox.addEventListener('click', () => {
    elements.lightbox.classList.remove('visible');
    elements.lightbox.setAttribute('aria-hidden', 'true');
  });

  // Delete snapshot
  elements.btnDeleteSnap.addEventListener('click', () => {
    const imgSrc = elements.lightboxImg.src;
    deleteSnapshot(imgSrc);
  });

  // Window Resize
  window.addEventListener('resize', resizeCanvases);

  // Floating Toolbar Button Bindings
  
  // Grid helper toggle
  elements.btnToggleGrid.addEventListener('click', () => {
    state.showGrid = !state.showGrid;
    elements.btnToggleGrid.classList.toggle('active', state.showGrid);
    if (state.gridHelper) state.gridHelper.visible = state.showGrid && !state.vtoMode;
  });
  
  // Body Mesh Helper toggle
  elements.btnToggleBodyMesh.addEventListener('click', () => {
    state.showOccluderDebug = !state.showOccluderDebug;
    elements.btnToggleBodyMesh.classList.toggle('active', state.showOccluderDebug);
    updateOccluderMaterial();
  });
  
  // Reset Camera View
  elements.btnResetView.addEventListener('click', () => {
    state.camera.position.set(0, 0, 4.5);
    state.camera.lookAt(0, 0, 0);
    if (state.controls) {
      state.controls.target.set(0, 0, 0);
      state.controls.update();
    }
  });
  
  // Gizmo modes
  elements.btnGizmoTranslate.addEventListener('click', () => setGizmoMode('translate'));
  elements.btnGizmoRotate.addEventListener('click', () => setGizmoMode('rotate'));
  elements.btnGizmoScale.addEventListener('click', () => setGizmoMode('scale'));
  elements.btnGizmoNone.addEventListener('click', () => setGizmoMode('none'));
  
  // Toggle VTO button
  elements.btnToggleVTO.addEventListener('click', () => {
    if (state.vtoMode) {
      startPlaygroundMode();
    } else {
      startVTOMode();
    }
  });

  // Custom GLB Upload Event listeners
  elements.btnUploadGlb.addEventListener('click', () => {
    elements.inputUploadGlb.click();
  });

  elements.inputUploadGlb.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) {
      handleGlbUpload(file);
    }
  });

  elements.btnClearModel.addEventListener('click', () => {
    if (confirm("Are you sure you want to clear the active garment?")) {
      clearActiveModel();
    }
  });

  elements.btnResetTransform.addEventListener('click', () => {
    resetGarmentTransform();
  });
}

// Reset fitting offsets
function resetFittingOffsets() {
  state.offsets.scale = 1.0;
  state.offsets.heightShift = 0.0;
  state.offsets.depthShift = -0.05;
  state.offsets.pitch = 0.0;
  state.offsets.yaw = 0.0;
  
  // Reset occlusion controls based on mode
  state.enableOcclusion = true;
  
  if (!state.vtoMode) {
    state.showOccluderDebug = true;
    elements.btnToggleBodyMesh.classList.add('active');
  } else {
    state.showOccluderDebug = false;
    elements.btnToggleBodyMesh.classList.remove('active');
  }
  
  updateOccluderMaterial();
  updateChildTransforms();
  
  // Reset gizmo mode
  setGizmoMode('translate');
  
  console.log("Fitting offsets reset to defaults.");
}

// ==========================================================================
// CAPTURE & SNAPSHOT GALLERY
// ==========================================================================

function captureSnapshot() {
  const container = elements.viewportContainer;
  const width = container.clientWidth;
  const height = container.clientHeight;
  
  // Flash Screen animation
  container.classList.add('camera-flash');
  setTimeout(() => container.classList.remove('camera-flash'), 400);

  // Play a camera shutter click audio if desired, or play micro-animations
  
  // Create temporary merge canvas
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  
  // 1. Draw webcam feed
  // If mirrored, flip the canvas context horizontally when drawing video
  if (state.mirrored) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(elements.video, 0, 0, canvas.width, canvas.height);
  
  // Restore normal scale
  if (state.mirrored) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  
  // 2. Draw Three.js WebGL canvas (rendered overlays on top)
  ctx.drawImage(elements.threeCanvas, 0, 0, canvas.width, canvas.height);
  
  // 3. Save snapshot to Local Storage
  try {
    const dataUrl = canvas.toDataURL('image/png');
    saveSnapshotToStorage(dataUrl);
    loadSavedSnapshots(); // Reload shelf
  } catch (err) {
    console.error("Error generating snapshot:", err);
  }
}

// Load snapshots from LocalStorage
function loadSavedSnapshots() {
  const saved = JSON.parse(localStorage.getItem('aura_tryon_snapshots') || '[]');
  
  if (saved.length === 0) {
    elements.floatingGallery.classList.remove('visible');
    elements.galleryShelf.innerHTML = '';
  } else {
    elements.floatingGallery.classList.add('visible');
    elements.galleryShelf.innerHTML = '';
    
    // Load reverse chronological order (newest first)
    saved.slice().reverse().forEach((imgData, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'gallery-thumb-wrapper';
      wrapper.innerHTML = `
        <img src="${imgData}" alt="Try-On Snapshot ${index + 1}">
        <div class="gallery-thumb-overlay">
          <i class="fa-solid fa-expand"></i>
        </div>
      `;
      wrapper.addEventListener('click', () => openLightbox(imgData));
      elements.galleryShelf.appendChild(wrapper);
    });
  }
}

// Save snapshot to local storage
function saveSnapshotToStorage(dataUrl) {
  const saved = JSON.parse(localStorage.getItem('aura_tryon_snapshots') || '[]');
  
  // Cap at 6 snapshots to prevent LocalStorage quota limits (max ~5MB)
  if (saved.length >= 6) {
    saved.shift(); // remove oldest
  }
  
  saved.push(dataUrl);
  localStorage.setItem('aura_tryon_snapshots', JSON.stringify(saved));
}

// Delete Snapshot
function deleteSnapshot(imgSrc) {
  let saved = JSON.parse(localStorage.getItem('aura_tryon_snapshots') || '[]');
  saved = saved.filter(item => item !== imgSrc);
  localStorage.setItem('aura_tryon_snapshots', JSON.stringify(saved));
  
  elements.lightbox.classList.remove('visible');
  elements.lightbox.setAttribute('aria-hidden', 'true');
  loadSavedSnapshots();
}

// Open Lightbox popup
function openLightbox(imgSrc) {
  elements.lightboxImg.src = imgSrc;
  elements.btnDownload.href = imgSrc;
  elements.lightbox.classList.add('visible');
  elements.lightbox.setAttribute('aria-hidden', 'false');
}

// ==========================================================================
// ADAPTIVE SIGNAL FILTERING (OneEuroFilter)
// ==========================================================================

class LowPassFilter {
  constructor(alpha, initval = 0.0) {
    this.y = this.s = initval;
    this.a = alpha;
    this.initialized = false;
  }

  setAlpha(alpha) {
    this.a = alpha;
  }

  filter(value) {
    let result;
    if (this.initialized) {
      result = this.a * value + (1.0 - this.a) * this.s;
    } else {
      result = value;
      this.initialized = true;
    }
    this.y = value;
    this.s = result;
    return result;
  }

  filterWithAlpha(value, alpha) {
    this.setAlpha(alpha);
    return this.filter(value);
  }

  hasLastRawValue() {
    return this.initialized;
  }

  lastRawValue() {
    return this.y;
  }

  reset() {
    this.initialized = false;
  }
}

class OneEuroFilter {
  constructor(freq, mincutoff = 1.0, beta_ = 0.0, dcutoff = 1.0) {
    this.freq = freq;
    this.mincutoff = mincutoff;
    this.beta_ = beta_;
    this.dcutoff = dcutoff;
    this.x = new LowPassFilter(this._alpha(mincutoff));
    this.dx = new LowPassFilter(this._alpha(dcutoff));
    this.lasttime = undefined;
  }

  _alpha(cutoff) {
    const te = 1.0 / this.freq;
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / te);
  }

  setFrequency(f) {
    this.freq = f;
  }

  setMinCutoff(mc) {
    this.mincutoff = mc;
  }

  setBeta(b) {
    this.beta_ = b;
  }

  setDerivateCutoff(dc) {
    this.dcutoff = dc;
  }

  reset() {
    this.x.reset();
    this.dx.reset();
    this.lasttime = undefined;
  }

  filter(value, timestamp = undefined) {
    if (this.lasttime !== undefined && timestamp !== undefined) {
      const dt = timestamp - this.lasttime;
      if (dt > 0) {
        this.freq = 1.0 / dt;
      }
    }
    this.lasttime = timestamp;

    const dvalue = this.x.hasLastRawValue()
      ? (value - this.x.lastRawValue()) * this.freq
      : 0.0;
    const edvalue = this.dx.filterWithAlpha(dvalue, this._alpha(this.dcutoff));
    const cutoff = this.mincutoff + this.beta_ * Math.abs(edvalue);
    return this.x.filterWithAlpha(value, this._alpha(cutoff));
  }
}

// Initialize the Try-On application on DOM ready
document.addEventListener('DOMContentLoaded', init);
