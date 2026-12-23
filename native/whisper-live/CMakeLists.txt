# Copied into whisper.cpp's examples/whisper-live and added to examples/CMakeLists.txt by .github/workflows/whisper.yml
add_executable(whisper-live whisper-live.cpp)
include(DefaultTargetOptions)
target_link_libraries(whisper-live PRIVATE whisper ${CMAKE_THREAD_LIBS_INIT})
