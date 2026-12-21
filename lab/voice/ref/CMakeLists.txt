cmake_minimum_required(VERSION 3.15)
project(nama_pitch_ref LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(NOT DEFINED JUCE_PATH)
    set(JUCE_PATH "D:/vstdev/plugins/JUCE")
endif()
if(NOT DEFINED VOICE_LAB_CPP)
    set(VOICE_LAB_CPP "${CMAKE_CURRENT_SOURCE_DIR}/../../../../voice-lab/cpp")
endif()

add_executable(pitch_ref main.cpp
    "${JUCE_PATH}/modules/juce_core/juce_core.cpp")
if(MSVC)
    target_compile_options(pitch_ref PRIVATE /utf-8)
endif()
target_compile_definitions(pitch_ref PRIVATE
    JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
    JUCE_STANDALONE_APPLICATION=1)
target_include_directories(pitch_ref PRIVATE
    "${JUCE_PATH}/modules"
    "${VOICE_LAB_CPP}")

if(NOT DEFINED VOICE_LAB_PLUGINS_CPP)
    set(VOICE_LAB_PLUGINS_CPP "${CMAKE_CURRENT_SOURCE_DIR}/../../../../voice-lab/cpp/plugins")
endif()
add_executable(flatten_ref flatten_ref.cpp
    "${JUCE_PATH}/modules/juce_core/juce_core.cpp"
    "${JUCE_PATH}/modules/juce_audio_basics/juce_audio_basics.cpp")
if(MSVC)
    target_compile_options(flatten_ref PRIVATE /utf-8)
endif()
target_compile_definitions(flatten_ref PRIVATE
    JUCE_GLOBAL_MODULE_SETTINGS_INCLUDED=1
    JUCE_STANDALONE_APPLICATION=1)
target_include_directories(flatten_ref PRIVATE
    "${JUCE_PATH}/modules"
    "${VOICE_LAB_PLUGINS_CPP}/nama-tune"
    "${VOICE_LAB_PLUGINS_CPP}/shared")
