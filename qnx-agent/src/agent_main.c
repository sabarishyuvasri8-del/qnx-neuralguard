#if !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "neuralguard_agent.h"
#include "periodic_workload.h"
#include "qnx_platform.h"

#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

static volatile sig_atomic_t g_running = 1;

static void handle_signal(int sig) {
    (void)sig;
    g_running = 0;
}

static void emit_heartbeat(
    ng_event_recorder_t *rec,
    const char *source_id,
    uint64_t seq_num,
    const ng_platform_health_t *health,
    bool is_qnx
) {
    char buf[NG_MAX_FRAME_BYTES];
    char rss_buf[32];
    if (health->agent_rss_bytes.available) {
        snprintf(rss_buf, sizeof(rss_buf), "%lld", (long long)health->agent_rss_bytes.value);
    } else {
        snprintf(rss_buf, sizeof(rss_buf), "null");
    }

    char qnx_ver_buf[48];
    if (strcmp(health->qnx_version, "unavailable") == 0) {
        snprintf(qnx_ver_buf, sizeof(qnx_ver_buf), "null");
    } else {
        snprintf(qnx_ver_buf, sizeof(qnx_ver_buf), "\"%s\"", health->qnx_version);
    }

    uint64_t now = ng_monotonic_now_ns();
    int n = snprintf(
        buf,
        sizeof(buf),
        "{\"schema_version\":\"%s\",\"event_id\":\"%s-hb-%llu\",\"sequence_num\":%llu,"
        "\"timestamp_monotonic_ns\":%llu,\"source_id\":\"%s\",\"source_kind\":\"%s\","
        "\"process_id\":%d,\"thread_id\":0,\"event_type\":\"agent_heartbeat\","
        "\"task_name\":\"neuralguard_agent\",\"measurement\":1.0,\"measurement_unit\":\"bool\","
        "\"severity\":\"info\",\"metadata\":{\"target_os\":\"%s\",\"target_arch\":\"%s\","
        "\"qnx_version\":%s,\"clock_source\":\"CLOCK_MONOTONIC\","
        "\"agent_cpu_percent\":null,\"agent_rss_bytes\":%s,"
        "\"ring_buffer_occupancy\":%zu,\"dropped_events\":%llu}}\n",
        NG_SCHEMA_VERSION,
        source_id,
        (unsigned long long)seq_num,
        (unsigned long long)seq_num,
        (unsigned long long)now,
        source_id,
        is_qnx ? "qnx_target" : "synthetic",
        (int)getpid(),
        health->os_name,
        health->arch_name,
        qnx_ver_buf,
        rss_buf,
        ng_recorder_occupancy(rec),
        (unsigned long long)rec->total_dropped
    );
    if (n > 0 && (size_t)n < sizeof(buf)) {
        (void)ng_recorder_push(rec, buf);
    }
}

int main(int argc, char **argv) {
    const char *host = "127.0.0.1";
    uint16_t port = 9100;
    const char *source_id = "qnx8-target-01";
    const char *auth_token = "";

    ng_workload_config_t wcfg;
    memset(&wcfg, 0, sizeof(wcfg));
    snprintf(wcfg.task_name, sizeof(wcfg.task_name), "sensor_pipeline");
    wcfg.period_ns = 20000000ULL;             /* 20 ms */
    wcfg.relative_deadline_ns = 4000000ULL;   /* 4 ms */
    wcfg.execution_budget_ns = 3200000ULL;    /* 3.2 ms */
    wcfg.base_work_ns = 2000000ULL;           /* 2.0 ms */
    wcfg.overrun_work_ns = 6000000ULL;        /* 6.0 ms */
    wcfg.overrun_after_activation = 0;
    wcfg.iterations = 50;

    for (int i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--host") == 0 && i + 1 < argc) host = argv[++i];
        else if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) port = (uint16_t)atoi(argv[++i]);
        else if (strcmp(argv[i], "--source-id") == 0 && i + 1 < argc) source_id = argv[++i];
        else if (strcmp(argv[i], "--task") == 0 && i + 1 < argc) snprintf(wcfg.task_name, sizeof(wcfg.task_name), "%s", argv[++i]);
        else if (strcmp(argv[i], "--period-us") == 0 && i + 1 < argc) wcfg.period_ns = (uint64_t)atoll(argv[++i]) * 1000ULL;
        else if (strcmp(argv[i], "--deadline-us") == 0 && i + 1 < argc) wcfg.relative_deadline_ns = (uint64_t)atoll(argv[++i]) * 1000ULL;
        else if (strcmp(argv[i], "--budget-us") == 0 && i + 1 < argc) wcfg.execution_budget_ns = (uint64_t)atoll(argv[++i]) * 1000ULL;
        else if (strcmp(argv[i], "--work-us") == 0 && i + 1 < argc) wcfg.base_work_ns = (uint64_t)atoll(argv[++i]) * 1000ULL;
        else if (strcmp(argv[i], "--overrun-after") == 0 && i + 1 < argc) wcfg.overrun_after_activation = (uint64_t)atoll(argv[++i]);
        else if (strcmp(argv[i], "--overrun-us") == 0 && i + 1 < argc) wcfg.overrun_work_ns = (uint64_t)atoll(argv[++i]) * 1000ULL;
        else if (strcmp(argv[i], "--iterations") == 0 && i + 1 < argc) wcfg.iterations = (uint64_t)atoll(argv[++i]);
    }

    signal(SIGINT, handle_signal);
    signal(SIGTERM, handle_signal);

    const bool is_qnx = (NG_TARGET_QNX == 1);
    ng_event_recorder_t recorder;
    ng_deadline_tracker_t tracker;
    ng_telemetry_exporter_t exporter;
    ng_recorder_init(&recorder);
    ng_deadline_tracker_init(&tracker);
    ng_exporter_init(&exporter, host, port, source_id, auth_token);

    ng_platform_health_t health;
    ng_platform_sample_health(&health);

    uint64_t seq = 1;
    emit_heartbeat(&recorder, source_id, seq++, &health, is_qnx);
    (void)ng_exporter_flush(&exporter, &recorder);

    uint64_t origin_ns = ng_monotonic_now_ns();
    uint64_t k = 0;
    char line[NG_MAX_FRAME_BYTES];

    while (g_running && (wcfg.iterations == 0 || k < wcfg.iterations)) {
        uint64_t nominal_release = origin_ns + (k + 1) * wcfg.period_ns;
        ng_platform_sleep_until_ns(nominal_release);

        uint64_t release_ns = nominal_release;
        uint64_t start_ns = ng_monotonic_now_ns();
        int64_t cpu_start = ng_thread_cputime_now_ns();

        uint64_t work_ns = (wcfg.overrun_after_activation > 0 && k >= wcfg.overrun_after_activation)
                         ? wcfg.overrun_work_ns
                         : wcfg.base_work_ns;
        ng_test_workload_busy_spin_ns(work_ns);

        int64_t cpu_end = ng_thread_cputime_now_ns();
        uint64_t completion_ns = ng_monotonic_now_ns();

        ng_activation_input_t act;
        memset(&act, 0, sizeof(act));
        act.activation_id = k;
        act.release_ns = release_ns;
        act.start_ns = start_ns;
        act.completion_ns = completion_ns;
        act.period_ns = wcfg.period_ns;
        act.nominal_release_ns = nominal_release;
        act.relative_deadline_ns = wcfg.relative_deadline_ns;
        act.execution_budget_ns = wcfg.execution_budget_ns;
        act.cpu_time_ns = (cpu_start >= 0 && cpu_end >= cpu_start) ? (cpu_end - cpu_start) : -1;
        act.priority = -1;
        act.pid = (int32_t)getpid();
        act.tid = 1;
        snprintf(act.task_name, sizeof(act.task_name), "%s", wcfg.task_name);

        ng_deadline_eval_t ev = ng_deadline_evaluate(&tracker, &act);
        if (ng_format_activation_ndjson(line, sizeof(line), source_id, seq++, &act, &ev, is_qnx) > 0) {
            (void)ng_recorder_push(&recorder, line);
        }

        if (k % 10 == 0) {
            ng_platform_sample_health(&health);
            emit_heartbeat(&recorder, source_id, seq++, &health, is_qnx);
        }

        (void)ng_exporter_flush(&exporter, &recorder);
        k++;
    }

    ng_exporter_disconnect(&exporter);
    printf(
        "neuralguard_agent complete: activations=%llu misses=%llu overruns=%llu sent=%llu dropped=%llu\n",
        (unsigned long long)tracker.total_activations,
        (unsigned long long)tracker.missed_deadlines,
        (unsigned long long)tracker.execution_overruns,
        (unsigned long long)exporter.frames_sent,
        (unsigned long long)recorder.total_dropped
    );
    return 0;
}
