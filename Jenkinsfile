pipeline {
    agent any

    options {
        skipDefaultCheckout(true)   // checkout dilakukan eksplisit di Stage 1
        disableConcurrentBuilds()
    }

    environment {
        COMPOSE_PROJECT_NAME = 'presensi-logbook'
        REPLICAS = '2'
    }

    stages {
        stage('Checkout SCM') {
            steps {
                checkout scm
                sh 'git log -1 --oneline'
            }
        }

        stage('Syntax & Integrity Test') {
            steps {
                // 1) Validasi sintaks Python
                sh 'python3 -m py_compile backend/app.py backend/test_app.py'
                // 2) Validasi konfigurasi Compose
                sh 'docker compose config -q'
                // 3) Unit test di dalam image backend (DB sementara, tidak menyentuh volume produksi)
                sh 'docker compose build backend'
                sh 'docker compose run --rm --no-deps -e DB_PATH=/tmp/test.db backend python -m unittest -v test_app'
            }
        }

        stage('Build & Scale Deploy') {
            steps {
                sh 'docker compose up -d --build --scale backend=${REPLICAS} --wait'
                // Nginx me-resolve IP replika saat start -> reload agar mengenali replika baru
                sh 'docker compose restart nginx'
                sh 'docker compose ps'
            }
        }

        stage('Health Check Verification') {
            steps {
                sh '''
                    for i in $(seq 1 20); do
                        if docker run --rm --network app-net curlimages/curl:8.10.1 -fsS http://nginx/api/health; then
                            echo ""
                            echo "Health check OK - layanan siap menerima traffic"
                            exit 0
                        fi
                        echo "Menunggu layanan siap... percobaan $i"
                        sleep 3
                    done
                    echo "Health check GAGAL"
                    exit 1
                '''
                // Bukti load balancing: X-Handled-By harus berganti-ganti
                sh '''
                    for i in 1 2 3 4; do
                        docker run --rm --network app-net curlimages/curl:8.10.1 -sI http://nginx/api/health | grep -i x-handled-by
                    done
                '''
            }
        }
    }

    post {
        success { echo 'Deploy sukses!' }
        failure { sh 'docker compose logs --tail=50 || true' }
    }
}
