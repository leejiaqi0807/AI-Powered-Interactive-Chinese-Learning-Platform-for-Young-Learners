FROM eclipse-temurin:21-jdk-jammy@sha256:b2711c65970c1227197c29c46e669bfdbb137524e9da0e664703a140ec25a040 AS toolchain
# The Maven wrapper checksum is pinned to the ZIP distribution.
RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip \
    && rm -rf /var/lib/apt/lists/*

FROM toolchain AS build
WORKDIR /src
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN --mount=type=cache,target=/root/.m2 sh mvnw -B -ntp --version
COPY src/main/ src/main/
RUN --mount=type=cache,target=/root/.m2 sh mvnw -B -ntp -Dmaven.test.skip=true package

FROM eclipse-temurin:21-jre-jammy@sha256:a8bff88f760e87e0c8844f8461f807c203fd5e8f78c951c843024647e965eaf5 AS runtime
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 spark \
    && useradd --uid 10001 --gid spark --create-home spark \
    && install -d -o spark -g spark /data/uploads
WORKDIR /app
USER spark
EXPOSE 8080

FROM runtime AS development
COPY --from=toolchain /opt/java/openjdk /opt/jdk
COPY --from=toolchain /usr/bin/unzip /usr/bin/unzip
ENV JAVA_HOME=/opt/jdk
ENV PATH="${JAVA_HOME}/bin:${PATH}"
RUN mkdir -p /home/spark/.m2
WORKDIR /src

FROM runtime AS production
COPY --from=build /src/target/mandarinspark.jar app.jar
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
