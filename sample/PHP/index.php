<?php

declare(strict_types=1);

$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
$stateFile = __DIR__ . '/state.txt';
$video = trim((string) @file_get_contents($stateFile)) === 'blue' ? 'blue' : 'red';

function sendJson(array $data): never
{
	header('Content-Type: application/json');
	header('Cache-Control: no-store');
	echo json_encode($data, JSON_THROW_ON_ERROR);
	exit;
}

if ($path === '/config') {
	sendJson([
		'success' => true,
		'data' => ['endpoints' => [
			'page' => 'https://www.google.com/',
			'info' => '/info',
			'button1Pressed' => ['action' => 'request', 'type' => 'POST', 'url' => '/next'],
			'bothButtonsPressed' => ['action' => 'toggleWindow'],
		]],
		'error' => null,
	]);
}

if ($path === '/info') {
	$file = __DIR__ . "/videos/$video.mp4";
	sendJson([
		'success' => true,
		'data' => [
			'video' => "$video.mp4",
			'downloadUrl' => "/videos/$video.mp4",
			'checksum' => hash_file('sha256', $file),
			'overlays' => [[
				'type' => 'text',
				'text' => strtoupper($video),
				'position' => 'bottom',
				'fontSize' => 20,
				'color' => '#FFFFFF',
			]],
		],
		'error' => null,
	]);
}

if ($path === '/next' && $_SERVER['REQUEST_METHOD'] === 'POST') {
	$video = $video === 'red' ? 'blue' : 'red';
	file_put_contents($stateFile, $video, LOCK_EX);
	sendJson(['success' => true, 'video' => $video]);
}

if ($path === '/videos/red.mp4' || $path === '/videos/blue.mp4') {
	$file = __DIR__ . $path;
	header('Content-Type: video/mp4');
	header('Content-Length: ' . filesize($file));
	readfile($file);
	exit;
}

http_response_code(404);
echo 'Not found';
