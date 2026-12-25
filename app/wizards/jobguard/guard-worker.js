// Measures the cuts of a job in the background: a large 3D carving takes seconds, and the Stop button has to keep working
self.window = self; // the shared files look for a window
importScripts('../jobcheck/gcode-analysis.js', 'guard-analysis.js');

self.onmessage = function(event) {
  var job = event.data;
  try {
    self.postMessage({
      key: job.key,
      result: GuardAnalysis.measureCuts(job.gcode, job.parts, job.surface, job.offset)
    });
  } catch (error) {
    self.postMessage({
      key: job.key,
      result: false
    });
  }
};
