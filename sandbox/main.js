/* global PluginManager, $plugins, SceneManager, Scene_Boot */
PluginManager.setup($plugins);
window.addEventListener('load', function() {
    SceneManager.run(Scene_Boot);
});
