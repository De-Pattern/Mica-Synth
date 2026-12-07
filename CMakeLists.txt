cmake_minimum_required(VERSION 3.22)
# macOS: one build for Apple silicon and Intel, back to macOS 11. These must be set before project().
set(CMAKE_OSX_DEPLOYMENT_TARGET "11.0" CACHE STRING "Oldest macOS the build runs on")

set(MICA_VERSION "0.1.0" CACHE STRING "Version shown in the menu and reported to hosts")
project(Mica VERSION ${MICA_VERSION} LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Static MSVC runtime so mica.exe runs on any Windows machine without the VC++ redistributable.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")

# JUCE: use a local checkout if given (-DMICA_JUCE_DIR=...), otherwise fetch the pinned release.
set(MICA_JUCE_DIR "" CACHE PATH "Path to a local JUCE checkout")
if(MICA_JUCE_DIR)
    add_subdirectory(${MICA_JUCE_DIR} juce)
else()
    include(FetchContent)
    FetchContent_Declare(juce GIT_REPOSITORY https://github.com/juce-framework/JUCE.git GIT_TAG 8.0.4 GIT_SHALLOW TRUE)
    FetchContent_MakeAvailable(juce)
endif()

# Standalone and VST3 everywhere, plus an Audio Unit on macOS.
set(MICA_FORMATS Standalone VST3)
if(APPLE)
    list(APPEND MICA_FORMATS AU)
endif()

juce_add_plugin(Mica
    COMPANY_NAME "De-Pattern"
    PRODUCT_NAME "mica"
    BUNDLE_ID "com.depattern.mica"
    IS_SYNTH TRUE
    NEEDS_MIDI_INPUT TRUE
    NEEDS_MIDI_OUTPUT FALSE
    IS_MIDI_EFFECT FALSE
    EDITOR_WANTS_KEYBOARD_FOCUS TRUE
    COPY_PLUGIN_AFTER_BUILD FALSE
    NEEDS_WEB_BROWSER TRUE
    NEEDS_WEBVIEW2 TRUE
    ICON_BIG "${CMAKE_CURRENT_SOURCE_DIR}/Source/Plugin/icon.png"
    PLUGIN_MANUFACTURER_CODE Dptn
    PLUGIN_CODE Mica
    FORMATS ${MICA_FORMATS})

# The surface: the same files run in a browser (with engine.js) and inside the plugin (with the C++ engine).
juce_add_binary_data(MicaUi SOURCES ui/index.html ui/app.js ui/core.js ui/bridge.js ui/fonts/InterTight.ttf ui/fonts/Newsreader-Italic.ttf)
set_target_properties(MicaUi PROPERTIES POSITION_INDEPENDENT_CODE TRUE)

target_sources(Mica PRIVATE Source/Plugin/PluginProcessor.cpp Source/Plugin/PluginEditor.cpp)
target_compile_definitions(Mica PUBLIC JUCE_WEB_BROWSER=1 JUCE_USE_WIN_WEBVIEW2_WITH_STATIC_LINKING=1 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0 JUCE_DISPLAY_SPLASH_SCREEN=0 _USE_MATH_DEFINES)
if(MSVC)
    target_compile_options(Mica PRIVATE /utf-8)
endif()
target_link_libraries(Mica PRIVATE MicaUi juce::juce_audio_utils juce::juce_gui_extra PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_lto_flags)

# The C++ engine against the page's, sample by sample (tools/engine_check.js writes the scenes and compares).
add_executable(mica_engine_check tools/engine_check.cpp)
target_compile_definitions(mica_engine_check PRIVATE _USE_MATH_DEFINES)
set_target_properties(mica_engine_check PROPERTIES EXCLUDE_FROM_ALL TRUE)

# The C++ map against the page's own controls (cases in tools/map_cases.txt, from tools/map_dump.py).
add_executable(mica_map_check tools/map_check.cpp)
target_compile_definitions(mica_map_check PRIVATE _USE_MATH_DEFINES)
set_target_properties(mica_map_check PROPERTIES EXCLUDE_FROM_ALL TRUE)

# The processor with no window: automation, MIDI learn, motion, the drawn table, the host's clock and the state round trip.
add_executable(mica_plugin_check tools/plugin_check.cpp)
target_include_directories(mica_plugin_check PRIVATE $<TARGET_PROPERTY:Mica,INCLUDE_DIRECTORIES>)
target_compile_definitions(mica_plugin_check PRIVATE $<TARGET_PROPERTY:Mica,COMPILE_DEFINITIONS>)
target_link_libraries(mica_plugin_check PRIVATE Mica)
set_target_properties(mica_plugin_check PROPERTIES EXCLUDE_FROM_ALL TRUE)
